#!/usr/bin/env node
/**
 * Mengisi database KOSONG dengan skema RealKost terbaru tanpa data dummy.
 *
 *   DATABASE_URL=<url database baru, koneksi langsung> node scripts/db-bootstrap.mjs
 *   lalu: npm run db:migrate   (menjalankan migrasi 0008+)
 *
 * Isi: src/db/bootstrap/schema.sql (snapshot skema migrasi 0007) + reference-data.sql (17 fasilitas)
 *      + migration-state.sql (0001–0007 dicatat sudah diterapkan). Semuanya dalam SATU transaksi.
 *
 * Pengaman: menolak realkost_dev / realkost_dbtech / postgres, dan menolak database yang sudah berisi tabel.
 * Tidak pernah membaca FINALKOST.sql dan tidak membawa data akun, booking, atau KTP.
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, '../src/db/bootstrap');
const FORBIDDEN = new Set(['realkost_dev', 'realkost_dbtech', 'postgres', 'template0', 'template1']);

const target = process.env.DATABASE_URL;
if (!target) {
  console.error('✖ Set DATABASE_URL ke database tujuan yang KOSONG (di shell, jangan di file).');
  process.exit(1);
}
const dbName = decodeURIComponent(new URL(target).pathname.replace(/^\//, ''));
if (FORBIDDEN.has(dbName)) {
  console.error(`✖ Menolak bootstrap ke "${dbName}".`);
  process.exit(1);
}

const files = ['schema.sql', 'reference-data.sql', 'migration-state.sql'].map((f) => path.join(dir, f));
for (const f of files) if (!existsSync(f)) { console.error(`✖ ${f} tidak ada.`); process.exit(1); }

const client = new pg.Client({ connectionString: target });
await client.connect();
try {
  const { rows: [who] } = await client.query('select current_database() as db, current_user as usr');
  if (who.db !== dbName) throw new Error(`Terhubung ke ${who.db}, padahal URL menunjuk ${dbName}.`);
  const { rows: [{ n }] } = await client.query(
    "select count(*)::int as n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind in ('r','p')");
  if (n > 0) throw new Error(`Database "${dbName}" tidak kosong (${n} tabel). Bootstrap hanya untuk database baru.`);
  console.log(`Target bootstrap: ${who.db} (user ${who.usr})`);

  await client.query('begin');
  for (const f of files) {
    await client.query(readFileSync(f, 'utf8'));
    console.log(`  ✔ ${path.basename(f)}`);
  }
  await client.query('commit');
  // Trigger memakai current_date: hari dihitung menurut WIB, bukan zona server (umumnya UTC di cloud).
  await client.query(`alter database "${dbName.replace(/"/g, '')}" set timezone to 'Asia/Jakarta'`);
  console.log('  ✔ timezone database = Asia/Jakarta');

  const { rows: [c] } = await client.query(`select
      (select count(*)::int from public.facility) as facility,
      (select count(*)::int from public.customer) + (select count(*)::int from public.owner) + (select count(*)::int from public.admin) as accounts,
      (select count(*)::int from public.realkost_migration) as migrations,
      (select count(*)::int from pg_constraint where not convalidated) as not_validated`);
  console.log(`✔ Bootstrap selesai: ${c.facility} fasilitas, ${c.accounts} akun, ${c.migrations} migrasi tercatat, ${c.not_validated} constraint belum tervalidasi.`);
  console.log('  Langkah berikutnya: npm run db:migrate (migrasi 0008+), lalu buat role aplikasi (docs/production/DATABASE_DEPLOYMENT_PLAN.md §4).');
} catch (err) {
  await client.query('rollback').catch(() => undefined);
  console.error(`✖ ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
