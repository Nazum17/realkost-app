#!/usr/bin/env node
/**
 * Menyiapkan database uji SEKALI PAKAI untuk tes integrasi dan E2E.
 *
 *   node scripts/db-test-prepare.mjs                 → realkost_test  = salinan realkost_dev (pg_dump read-only) + migrasi terbaru
 *   node scripts/db-test-prepare.mjs --clean         → realkost_clean_test = database bersih dari snapshot bootstrap + migrasi terbaru
 *   node scripts/db-test-prepare.mjs --ci            → realkost_ci_test = seperti realkost_test, untuk verifikasi pra-deploy
 *                                                      tanpa menyentuh realkost_test / realkost_clean_test
 *   node scripts/db-test-prepare.mjs --demo          → realkost_demo = database DEMO: bootstrap bersih + migrasi + dataset
 *                                                      sintetis tugas (scripts/seed-demo.ts). TIDAK berisi data realkost_dev.
 *   node scripts/db-test-prepare.mjs --demo-check    → realkost_demo_check = sama dengan --demo, untuk skrip bukti integrasi
 *                                                      (tidak mengubah database demo yang dipakai presentasi)
 *
 * Pengaman:
 *  - Sumber (realkost_dev) hanya DIBACA dengan pg_dump dalam transaksi read-only. Tidak pernah ditulis.
 *  - Hanya database bernama realkost_test / realkost_clean_test yang boleh di-DROP dan dibuat ulang.
 *  - realkost_dev dan realkost_dbtech tidak pernah menjadi target.
 *  - Password tidak pernah dicetak.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(here, '..');
const demoCheck = process.argv.includes('--demo-check');
const demo = demoCheck || process.argv.includes('--demo');
const clean = process.argv.includes('--clean');
const TARGET = demoCheck ? 'realkost_demo_check' : demo ? 'realkost_demo' : clean ? 'realkost_clean_test'
  : process.argv.includes('--ci') ? 'realkost_ci_test' : 'realkost_test';
const SOURCE = 'realkost_dev';
const ALLOWED_TARGETS = new Set(['realkost_test', 'realkost_clean_test', 'realkost_ci_test', 'realkost_demo', 'realkost_demo_check']);
const FORBIDDEN = new Set(['realkost_dev', 'realkost_dbtech', 'postgres']);

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

function readEnvFile(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/)
    .filter((l) => l.trim() && !l.trim().startsWith('#') && l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
}

function findBin(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const c = [process.env.PG_BIN && path.join(process.env.PG_BIN, exe), ...['18', '17', '16'].map((v) => path.join('C:\\Program Files\\PostgreSQL', v, 'bin', exe))].filter(Boolean);
  return c.find((p) => existsSync(p)) ?? exe;
}

const fileEnv = readEnvFile(path.join(apiRoot, '.env'));
const baseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;
if (!baseUrl) fail('DATABASE_URL tidak ditemukan (apps/api/.env).');
const url = new URL(baseUrl);
const urlFor = (db) => { const u = new URL(url); u.pathname = `/${db}`; return u.toString(); };

if (!ALLOWED_TARGETS.has(TARGET) || FORBIDDEN.has(TARGET)) fail(`Target ${TARGET} tidak diizinkan.`);

const pgEnv = {
  ...process.env,
  PGHOST: url.hostname || 'localhost', PGPORT: url.port || '5432',
  PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
};

const admin = new pg.Client({ connectionString: urlFor('postgres') });
await admin.connect();
const exists = (await admin.query('select 1 from pg_database where datname = $1', [TARGET])).rowCount > 0;
if (exists) {
  // Putuskan sesi yang masih terhubung ke DB uji (mis. server E2E yang lupa dimatikan), lalu buang.
  await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [TARGET]);
  await admin.query(`drop database ${TARGET}`);
  console.log(`• ${TARGET} lama dibuang (database uji sekali pakai).`);
}
await admin.query(`create database ${TARGET}`);
await admin.query(`alter database ${TARGET} set timezone to 'Asia/Jakarta'`);
await admin.end();
console.log(`• ${TARGET} dibuat.`);

if (!clean && !demo) {
  // Salinan realkost_dev: pg_dump hanya membaca (transaksi read-only), hasilnya dipulihkan ke DB uji.
  const dir = mkdtempSync(path.join(tmpdir(), 'rk-test-'));
  const dump = path.join(dir, 'dev.dump');
  try {
    const d = spawnSync(findBin('pg_dump'), ['-Fc', '--no-owner', '--no-privileges', '-d', SOURCE, '-f', dump],
      { env: { ...pgEnv, PGOPTIONS: '-c default_transaction_read_only=on' }, encoding: 'utf8' });
    if (d.status !== 0) fail(`pg_dump ${SOURCE} gagal: ${d.stderr}`);
    const r = spawnSync(findBin('pg_restore'), ['--no-owner', '--no-privileges', '--exit-on-error', '-d', TARGET, dump], { env: pgEnv, encoding: 'utf8' });
    if (r.status !== 0) fail(`pg_restore ke ${TARGET} gagal: ${r.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`• Skema + data ${SOURCE} disalin ke ${TARGET} (sumber hanya dibaca).`);
} else {
  const b = spawnSync(process.execPath, [path.join(here, 'db-bootstrap.mjs')], { env: { ...process.env, DATABASE_URL: urlFor(TARGET) }, encoding: 'utf8', stdio: 'inherit' });
  if (b.status !== 0) fail('Bootstrap gagal.');
}

// Migrasi terbaru (0008+) diterapkan ke DB uji saja.
const m = spawnSync(process.execPath, ['--import', 'tsx', 'src/db/migrate.ts', 'up'],
  { cwd: apiRoot, env: { ...process.env, DATABASE_URL: urlFor(TARGET), NODE_ENV: 'test', MAIL_TRANSPORT: 'memory' }, encoding: 'utf8', stdio: 'inherit' });
if (m.status !== 0) fail('Migrasi ke database uji gagal.');

if (demo) {
  const s = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed-demo.ts'],
    { cwd: apiRoot, env: { ...process.env, DATABASE_URL: urlFor(TARGET), NODE_ENV: 'development', MAIL_TRANSPORT: 'outbox' }, encoding: 'utf8', stdio: 'inherit' });
  if (s.status !== 0) fail('Seed demo gagal.');
}

if (clean) {
  // Sama dengan langkah deploy pertama: Super Admin pertama dibuat lewat admin:create (undangan, tanpa password di CLI).
  // Database menjaga agar selalu ada minimal satu Super Admin aktif, jadi admin uji bisa dibuat & dihapus di atasnya.
  const a = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/create-admin.ts',
    '--email', 'superadmin@realkost-clean-test.invalid', '--name', 'Super Admin Pertama', '--role', 'super_admin'],
  { cwd: apiRoot, env: { ...process.env, DATABASE_URL: urlFor(TARGET), NODE_ENV: 'test', MAIL_TRANSPORT: 'memory' }, encoding: 'utf8', stdio: 'inherit' });
  if (a.status !== 0) fail('Pembuatan Super Admin pertama gagal.');
}
console.log(`✔ ${TARGET} siap.`);
