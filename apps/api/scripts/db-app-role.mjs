#!/usr/bin/env node
/**
 * Membuat / memperbarui role database yang DIPAKAI API di produksi, dengan hak minimum.
 *
 *   DATABASE_URL=<url role OWNER, koneksi langsung>  APP_DB_PASSWORD=<acak, ≥ 24 karakter>  \
 *     node scripts/db-app-role.mjs [nama_role]          (default: realkost_app)
 *
 * Dijalankan SETELAH db:bootstrap + db:migrate, dan diulang setelah migrasi yang membuat tabel baru
 * (default privileges sudah menangani objek baru milik role owner, tapi menjalankan ulang aman).
 *
 * Hak role app (lihat docs/production/DATABASE_DEPLOYMENT_PLAN.md §4):
 *  - LOGIN, tanpa SUPERUSER / CREATEDB / CREATEROLE / BYPASSRLS / REPLICATION;
 *  - CONNECT ke database ini saja, USAGE schema public, tanpa CREATE (tanpa DDL);
 *  - SELECT/INSERT/UPDATE/DELETE pada tabel aplikasi, USAGE/SELECT pada sequence;
 *  - riwayat append-only: tanpa UPDATE/DELETE/TRUNCATE pada audit_log, booking_event, payment_notification;
 *  - tanpa akses ke tabel migrasi.
 * Password tidak pernah dicetak. Menolak realkost_dev / realkost_dbtech / postgres.
 */
import pg from 'pg';

const FORBIDDEN = new Set(['realkost_dev', 'realkost_dbtech', 'postgres', 'template0', 'template1']);
const APPEND_ONLY = ['audit_log', 'booking_event', 'payment_notification'];
const MIGRATION_TABLES = ['realkost_migration', 'realkost_migration_lock'];

const url = process.env.DATABASE_URL;
const password = process.env.APP_DB_PASSWORD;
const role = process.argv[2] ?? 'realkost_app';
if (!url) { console.error('✖ Set DATABASE_URL (role owner) di shell.'); process.exit(1); }
if (!password || password.length < 24) { console.error('✖ Set APP_DB_PASSWORD (acak, minimal 24 karakter) di shell.'); process.exit(1); }
if (!/^[a-z_][a-z0-9_]{2,40}$/.test(role)) { console.error('✖ Nama role tidak valid.'); process.exit(1); }
const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
if (FORBIDDEN.has(dbName)) { console.error(`✖ Menolak membuat role app untuk "${dbName}".`); process.exit(1); }

const client = new pg.Client({ connectionString: url });
await client.connect();
const q = (text, params) => client.query(text, params);
const ident = (s) => `"${s.replace(/"/g, '""')}"`;
try {
  const { rows: [who] } = await q('select current_database() as db, current_user as usr');
  if (who.db !== dbName) throw new Error(`Terhubung ke ${who.db}, padahal URL menunjuk ${dbName}.`);
  if (who.usr === role) throw new Error('Jalankan dengan role OWNER, bukan role app.');
  const { rows: [{ n }] } = await q("select count(*)::int as n from pg_tables where schemaname = 'public' and tablename = 'realkost_migration'");
  if (n === 0) throw new Error('Skema belum ada. Jalankan db:bootstrap dan db:migrate dulu.');

  // Password dikirim sebagai literal yang di-escape oleh driver (format()), tidak pernah dicetak.
  const lit = (await q('select quote_literal($1::text) as l', [password])).rows[0].l;
  const exists = (await q('select 1 from pg_roles where rolname = $1', [role])).rowCount > 0;
  if (exists) {
    // PG16+: role CREATEROLE non-superuser (mis. neondb_owner di Neon) tidak boleh menyebut SUPERUSER/REPLICATION/
    // BYPASSRLS di ALTER ROLE. Atribut itu tidak disentuh di sini dan diverifikasi bernilai false di bawah.
    await q(`alter role ${ident(role)} with login nocreatedb nocreaterole noinherit password ${lit}`);
  } else {
    await q(`create role ${ident(role)} with login nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit password ${lit}`);
  }
  console.log(`  ✔ role ${role} ${exists ? 'diperbarui' : 'dibuat'} (LOGIN, tanpa hak administratif)`);

  await q(`revoke all on database ${ident(dbName)} from public`);
  await q(`grant connect on database ${ident(dbName)} to ${ident(role)}`);
  await q('revoke create on schema public from public');
  await q(`grant usage on schema public to ${ident(role)}`);
  await q(`grant select, insert, update, delete on all tables in schema public to ${ident(role)}`);
  await q(`grant usage, select on all sequences in schema public to ${ident(role)}`);
  await q(`revoke update, delete, truncate on ${APPEND_ONLY.map(ident).join(', ')} from ${ident(role)}`);
  await q(`revoke all on ${MIGRATION_TABLES.map(ident).join(', ')} from ${ident(role)}`);
  await q(`alter default privileges in schema public grant select, insert, update, delete on tables to ${ident(role)}`);
  await q(`alter default privileges in schema public grant usage, select on sequences to ${ident(role)}`);
  console.log('  ✔ hak akses: DML tabel aplikasi, riwayat append-only, tanpa DDL, tanpa tabel migrasi');

  const { rows: [r] } = await q('select rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolreplication from pg_roles where rolname = $1', [role]);
  if (Object.values(r).some(Boolean)) throw new Error('Role app ternyata punya hak administratif.');
  const { rows: [h] } = await q(`select
      has_table_privilege($1, 'public.audit_log', 'INSERT') as audit_insert,
      has_table_privilege($1, 'public.audit_log', 'DELETE') as audit_delete,
      has_table_privilege($1, 'public.realkost_migration', 'SELECT') as migration_select,
      has_schema_privilege($1, 'public', 'CREATE') as schema_create`, [role]);
  if (!h.audit_insert || h.audit_delete || h.migration_select || h.schema_create) throw new Error(`Pemeriksaan hak gagal: ${JSON.stringify(h)}`);
  console.log(`✔ Role ${role} siap. Pakai role ini (bukan owner) di DATABASE_URL API.`);
} catch (err) {
  console.error(`✖ ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
