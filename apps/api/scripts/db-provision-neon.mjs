#!/usr/bin/env node
/**
 * Menyiapkan database PRODUKSI RealKost di Neon: database baru → bootstrap → migrasi → role app minimum →
 * verifikasi koneksi role app lewat pooler. Idempoten: aman dijalankan ulang.
 *
 *   NEON_OWNER_URL=<connection string neondb_owner, DIRECT (bukan -pooler)>  node scripts/db-provision-neon.mjs
 *
 * Opsional: TARGET_DB (default realkost), APP_ROLE (default realkost_app),
 *           SECRETS_DIR (default C:/Users/LENOVO/realkost-secrets), NEON_PROJECT_ID (default flat-water-83526453).
 *
 * Pengaman:
 *  - hanya host *.aws.neon.tech region ap-southeast-1 (Singapura); gladi lokal hanya dengan PROVISION_LOCAL_REHEARSAL=1
 *    ke localhost dan database berawalan realkost_rehearsal;
 *  - bila server mengungkap project id Neon dan berbeda dari NEON_PROJECT_ID → berhenti;
 *  - menolak realkost_dev, realkost_dbtech, postgres, template*; database lain di project hanya DIDAFTAR, tidak diubah;
 *  - tidak membaca FINALKOST.sql dan tidak membuat akun apa pun (Super Admin dibuat saat deploy);
 *  - URL dan password tidak pernah dicetak: output anak-proses disensor; password role app dan URL pooled
 *    ditulis ke SECRETS_DIR/neon.generated.env (di luar repositori).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET_DB = process.env.TARGET_DB ?? 'realkost';
const APP_ROLE = process.env.APP_ROLE ?? 'realkost_app';
const SECRETS_DIR = process.env.SECRETS_DIR ?? 'C:/Users/LENOVO/realkost-secrets';
const EXPECTED_PROJECT = process.env.NEON_PROJECT_ID ?? 'flat-water-83526453';
const FORBIDDEN = new Set(['realkost_dev', 'realkost_dbtech', 'postgres', 'template0', 'template1']);
const LOCAL = process.env.PROVISION_LOCAL_REHEARSAL === '1';

const fail = (msg) => { console.error(`✖ ${msg}`); process.exit(1); };
const raw = process.env.NEON_OWNER_URL;
if (!raw) fail('Set NEON_OWNER_URL (connection string role owner) di environment, jangan di berkas repositori.');
let ownerUrl;
try { ownerUrl = new URL(raw); } catch { fail('NEON_OWNER_URL bukan URL yang valid.'); }
const secrets = [decodeURIComponent(ownerUrl.password)].filter(Boolean);

/** Sensor: password yang diketahui dan bagian kredensial URL apa pun. */
const redact = (text) => {
  let out = String(text);
  for (const s of secrets) if (s.length >= 6) out = out.split(s).join('***');
  return out.replace(/(postgres(?:ql)?:\/\/)[^@\s/]+@/gi, '$1***@');
};
const say = (m) => console.log(redact(m));

// ---------------------------------------------------------------- 1. Pemeriksaan host & nama database
if (!/^[a-z_][a-z0-9_]{2,40}$/.test(TARGET_DB) || FORBIDDEN.has(TARGET_DB)) fail(`Nama database tujuan "${TARGET_DB}" ditolak.`);
if (LOCAL) {
  if (!['localhost', '127.0.0.1'].includes(ownerUrl.hostname) || !TARGET_DB.startsWith('realkost_rehearsal')) {
    fail('Mode gladi lokal hanya untuk localhost dan database berawalan realkost_rehearsal.');
  }
} else {
  if (!/\.aws\.neon\.tech$/.test(ownerUrl.hostname)) fail('Host bukan Neon (*.aws.neon.tech).');
  if (!ownerUrl.hostname.includes('.ap-southeast-1.')) fail('Host Neon bukan region Singapura (ap-southeast-1).');
}
// Owner memakai koneksi LANGSUNG (DDL & migrasi tidak lewat PgBouncer).
const directHost = ownerUrl.hostname.replace('-pooler.', '.');
const urlFor = (db, { user, password, host } = {}) => {
  const u = new URL(ownerUrl);
  u.pathname = `/${db}`;
  u.hostname = host ?? directHost;
  if (user) u.username = user;
  if (password) u.password = password;
  if (!LOCAL) {
    // verify-full: TLS + verifikasi sertifikat dan hostname. node-pg saat ini memperlakukan 'require' sama dengan
    // ini, tetapi pg v9 akan melonggarkan 'require' (semantik libpq) — jadi ditulis eksplisit.
    u.searchParams.set('sslmode', 'verify-full');
    u.searchParams.delete('channel_binding');
  }
  return u.toString();
};
/** TLS dilihat dari sisi KLIEN: di Neon TLS berakhir di proxy Neon, sehingga pg_stat_ssl di server selalu false. */
const tlsOf = (client) => {
  const stream = client.connection?.stream;
  return { encrypted: Boolean(stream?.encrypted), verified: stream?.authorized === true };
};
const region = ownerUrl.hostname.split('.').find((p) => /^[a-z]{2}-[a-z]+-\d+$/.test(p)) ?? ownerUrl.hostname;
const maintenanceDb = decodeURIComponent(ownerUrl.pathname.replace(/^\//, '')) || 'neondb';
if (FORBIDDEN.has(maintenanceDb) && maintenanceDb !== 'postgres') fail(`Tidak boleh terhubung ke "${maintenanceDb}".`);

async function connect(url) {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
  c.on('error', () => undefined);
  await c.connect();
  return c;
}
function run(label, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: apiRoot, env: { ...process.env, NEON_OWNER_URL: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const relay = (stream) => (chunk) => stream.write(redact(chunk.toString()).replace(/^/gm, '    '));
    child.stdout.on('data', relay(process.stdout));
    child.stderr.on('data', relay(process.stderr));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${label} gagal (exit ${code})`))));
  });
}

// ---------------------------------------------------------------- 2. Pra-pemeriksaan server
say(`[1] Pra-pemeriksaan ${LOCAL ? '(GLADI LOKAL)' : `Neon region ${region}`}`);
const admin = await connect(urlFor(maintenanceDb));
try {
  const { rows: [info] } = await admin.query(`select current_user as usr, current_setting('server_version') as version,
      (select rolcreatedb from pg_roles where rolname = current_user) as createdb,
      (select rolcreaterole from pg_roles where rolname = current_user) as createrole,
      (select rolsuper from pg_roles where rolname = current_user) as superuser`);
  const tls = tlsOf(admin);
  say(`    PostgreSQL ${info.version}; role ${info.usr} (superuser=${info.superuser}, createdb=${info.createdb}, createrole=${info.createrole}); TLS klien=${tls.encrypted}, sertifikat terverifikasi=${tls.verified}`);
  if (!LOCAL && !(tls.encrypted && tls.verified)) throw new Error('Koneksi ke Neon tidak memakai TLS dengan sertifikat terverifikasi.');
  if (Number.parseInt(info.version, 10) < 17) throw new Error('Butuh PostgreSQL ≥ 17.');
  const neonSettings = (await admin.query("select name, setting from pg_settings where name in ('neon.project_id', 'neon.tenant_id')")).rows;
  const proj = neonSettings.find((s) => s.name === 'neon.project_id')?.setting;
  if (proj && proj !== EXPECTED_PROJECT) throw new Error(`Project Neon ${proj} bukan ${EXPECTED_PROJECT}.`);
  say(`    project id dari server: ${proj ?? 'tidak diungkap server (dipastikan dari connection string)'}`);
  const dbs = (await admin.query('select datname from pg_database where not datistemplate order by 1')).rows.map((r) => r.datname);
  say(`    database yang ada: ${dbs.join(', ')} (tidak diubah)`);

  // ---------------------------------------------------------------- 3. Database tujuan
  if (dbs.includes(TARGET_DB)) {
    say(`[2] Database ${TARGET_DB} sudah ada → dipakai ulang (idempoten).`);
  } else {
    if (!info.createdb && !info.superuser) throw new Error('Role owner tidak punya CREATEDB.');
    await admin.query(`create database "${TARGET_DB}"`);
    say(`[2] Database ${TARGET_DB} dibuat (owner ${info.usr}).`);
  }
} finally {
  await admin.end();
}

// ---------------------------------------------------------------- 4. Bootstrap (hanya bila kosong)
const target = await connect(urlFor(TARGET_DB));
let state;
try {
  state = (await target.query(`select
      (select count(*)::int from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind in ('r','p')) as tables,
      to_regclass('public.realkost_migration') is not null as has_migrations`)).rows[0];
} finally {
  await target.end();
}
if (state.tables === 0) {
  say('[3] Bootstrap skema (tanpa data dummy):');
  await run('bootstrap', ['scripts/db-bootstrap.mjs'], { DATABASE_URL: urlFor(TARGET_DB) });
} else if (state.has_migrations) {
  say(`[3] Skema RealKost sudah ada (${state.tables} tabel) → bootstrap dilewati.`);
} else {
  fail(`Database ${TARGET_DB} berisi ${state.tables} tabel yang bukan skema RealKost. Berhenti tanpa mengubah apa pun.`);
}

// ---------------------------------------------------------------- 5. Migrasi
say('[4] Migrasi ke versi terbaru:');
await run('migrate', ['--import', 'tsx', 'src/db/migrate.ts', 'up'], { DATABASE_URL: urlFor(TARGET_DB) });

// ---------------------------------------------------------------- 6. Role app (password disimpan di luar repo)
mkdirSync(SECRETS_DIR, { recursive: true });
const secretsFile = path.join(SECRETS_DIR, LOCAL ? 'neon.rehearsal.env' : 'neon.generated.env');
const existing = existsSync(secretsFile) ? Object.fromEntries(readFileSync(secretsFile, 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) : {};
const appPassword = existing.APP_DB_PASSWORD || randomBytes(32).toString('base64url');
secrets.push(appPassword);
say(`[5] Role ${APP_ROLE} (hak minimum):`);
await run('db-app-role', ['scripts/db-app-role.mjs', APP_ROLE], { DATABASE_URL: urlFor(TARGET_DB), APP_DB_PASSWORD: appPassword });

const pooledHost = LOCAL ? directHost : directHost.replace(/^([^.]+)\./, '$1-pooler.');
const appPooledUrl = urlFor(TARGET_DB, { user: APP_ROLE, password: appPassword, host: pooledHost });
writeFileSync(secretsFile, [
  '# Dihasilkan oleh db-provision-neon.mjs. RAHASIA: jangan di-commit, jangan ditempel ke chat.',
  `# Diperbarui: ${new Date().toISOString()}`,
  `APP_DB_PASSWORD=${appPassword}`,
  `# DATABASE_URL untuk Render (role ${APP_ROLE}, lewat pooler, TLS wajib)`,
  `RENDER_DATABASE_URL=${appPooledUrl}`,
  '',
].join('\n'));
say(`    password & URL pooled ditulis ke ${secretsFile}`);

// ---------------------------------------------------------------- 7. Verifikasi sebagai role app lewat pooler
say(`[6] Verifikasi koneksi role app${LOCAL ? '' : ' lewat pooler'}:`);
const app = await connect(appPooledUrl);
try {
  const tls = tlsOf(app);
  const { rows: [v] } = await app.query(`select current_user as usr, current_database() as db, current_setting('TimeZone') as tz,
      (select count(*)::int from public.facility) as facilities,
      (select count(*)::int from public.owner) + (select count(*)::int from public.customer) + (select count(*)::int from public.admin) as accounts`);
  say(`    terhubung: role=${v.usr}, database=${v.db}, TLS klien=${tls.encrypted}, sertifikat terverifikasi=${tls.verified}, timezone=${v.tz}, fasilitas=${v.facilities}, akun=${v.accounts}`);
  if (v.usr !== APP_ROLE || v.db !== TARGET_DB) throw new Error('Identitas koneksi tidak sesuai.');
  if (!LOCAL && !(tls.encrypted && tls.verified)) throw new Error('Koneksi role app tidak memakai TLS dengan sertifikat terverifikasi.');
  const expectDenied = async (label, q) => {
    try { await app.query(q); throw new Error(`${label} seharusnya ditolak`); }
    catch (e) { if (e.code !== '42501') throw e; say(`    ditolak sesuai harapan: ${label}`); }
  };
  await expectDenied('CREATE TABLE (DDL)', 'create table public.zz_probe (id int)');
  await expectDenied('baca tabel migrasi', 'select 1 from public.realkost_migration limit 1');
  await expectDenied('DELETE audit_log', 'delete from public.audit_log where false');
  await expectDenied('UPDATE booking_event', 'update public.booking_event set note = note where false');
} finally {
  await app.end();
}

// ---------------------------------------------------------------- 8. Ringkasan dari sisi owner
const fin = await connect(urlFor(TARGET_DB));
try {
  const { rows: [s] } = await fin.query(`select
      (select string_agg(name, ',' order by name) from public.realkost_migration) as migrations,
      (select count(*)::int from pg_extension where extname = 'btree_gist') as btree_gist,
      (select count(*)::int from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE') as tables`);
  say(`[7] Selesai: ${s.tables} tabel, btree_gist=${s.btree_gist === 1}, migrasi=${s.migrations.split(',').length} (${s.migrations.split(',').at(-1)}).`);
  say('    Belum ada akun. Super Admin pertama dibuat saat deploy (admin:create), aplikasi belum di-deploy.');
} finally {
  await fin.end();
}
