#!/usr/bin/env node
/**
 * Demo lokal untuk presentasi (cadangan bila internet/hosting bermasalah).
 *
 *   node scripts/demo/run-local-demo.mjs            # API :4000 + website :5173 memakai database realkost_demo
 *   node scripts/demo/run-local-demo.mjs --reset    # bangun ulang realkost_demo dari dataset tugas dulu (±1 menit)
 *
 * Database: realkost_demo (lokal, terpisah dari realkost_dev/realkost_dbtech). Pembayaran: DEMO (tanpa uang).
 * Email: ditulis ke apps/api/var/outbox (tidak dikirim). Foto: apps/api/var/demo-uploads.
 * Hentikan dengan Ctrl+C (kedua proses ikut berhenti).
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const apiRoot = path.join(root, 'apps/api');
const webRoot = path.join(root, 'apps/web');
const DB = 'realkost_demo';

if (process.argv.includes('--reset')) {
  console.log(`• Membangun ulang ${DB} dari dataset tugas …`);
  const r = spawnSync(process.execPath, ['scripts/db-test-prepare.mjs', '--demo'], { cwd: apiRoot, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const local = Object.fromEntries(readFileSync(path.join(apiRoot, '.env'), 'utf8').split(/\r?\n/)
  .map((l) => /^\s*([A-Z_]+)\s*=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
const url = new URL(local.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(url.hostname)) { console.error('DATABASE_URL di apps/api/.env bukan PostgreSQL lokal.'); process.exit(1); }
url.pathname = `/${DB}`;

const api = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
  cwd: apiRoot, stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, DATABASE_URL: url.toString(), NODE_ENV: 'development', PORT: '4000', CORS_ORIGIN: 'http://localhost:5173',
    MAIL_TRANSPORT: 'outbox', PAYMENT_MODE: 'demo', AUTH_RATE_LIMIT_PER_IP: '300', STORAGE_DRIVER: 'local', UPLOAD_DIR: 'var/demo-uploads', BOOKING_SCHEDULER: 'on',
    PROXY_SECRET: '', DOTENV_CONFIG_PATH: path.join(apiRoot, 'tidak-ada.env') },
});
const web = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev', '--', '--port', '5173', '--strictPort'], {
  cwd: webRoot, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32',
});

const stop = () => { for (const p of [api, web]) if (!p.killed) p.kill(); };
process.on('SIGINT', () => { stop(); process.exit(0); });
for (const [name, p] of [['API', api], ['website', web]]) p.on('exit', (code) => { console.error(`${name} berhenti (kode ${code}).`); stop(); process.exit(code ?? 1); });

for (let i = 0; i < 120; i++) {
  try {
    const [a, w] = await Promise.all([fetch('http://localhost:4000/api/v1/health'), fetch('http://localhost:5173/')]);
    if (a.ok && w.ok) break;
  } catch { /* belum siap */ }
  await new Promise((r) => setTimeout(r, 500));
}
// Foto contoh berlisensi lewat website (pemilik unggah → admin demo setujui). Kos yang fotonya sudah sesuai dilewati.
const photos = spawnSync(process.execPath, [path.join(root, 'scripts/demo/seed-sample-photos.mjs'), 'http://localhost:5173'], { encoding: 'utf8' });
console.log(photos.status === 0 ? `• ${photos.stdout.trim().split('\n').pop()}` : `• Foto contoh gagal disiapkan: ${photos.stderr.trim().split('\n').pop()}`);
// Skenario terhubung: pesanan menunggu pemilik & pembayaran, tunggakan, chat, pengaduan. Langkah yang sudah ada dilewati.
const scenario = spawnSync(process.execPath, [path.join(root, 'scripts/demo/seed-scenario.mjs'), 'http://localhost:5173'], { encoding: 'utf8' });
console.log(scenario.status === 0 ? '• Skenario demo terhubung siap (pesanan, tunggakan, chat, pengaduan).' : `• Skenario demo gagal: ${scenario.stderr.trim().split('\n').pop()}`);
// Properti nyata (menggantikan 4 kos contoh lewat arsip) + skenario di atasnya. Langkah yang sudah ada dilewati.
for (const [file, done] of [['seed-real-properties.mjs', 'Properti nyata tayang (7 kos, 4 kos lama diarsipkan).'], ['seed-real-scenario.mjs', 'Skenario properti nyata siap (penghuni, tagihan, pesanan, chat, pengaduan).']]) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/demo', file), 'http://localhost:5173'], { encoding: 'utf8' });
  console.log(r.status === 0 ? `• ${done}` : `• ${file} gagal: ${r.stderr.trim().split('\n').pop()}`);
}
console.log(`
Demo lokal siap: http://localhost:5173   (database ${DB})
Akun (password: DEMO_PASSWORD di C:\\Users\\LENOVO\\realkost-secrets\\demo.env):
  pemilik       rina.kusuma@example.com        (FNR Kost, Malang — penghuni menunggak, pengajuan baru)
  pemilik       agus.santoso@example.com       (University Village C8 — dipesan belum masuk, belum bayar)
  pemilik       wulan.sari@example.com         (Kost Putri Nur Kholik, Malang — pengajuan Larasati menunggu)
  pemilik O003  bambang.prasetyo@example.com   (The 10 Residence, Jakarta)
  penyewa C005  rizky.p.2003@example.com       (memesan kamar)
  penyewa C009  yoga.aditya@example.com        (uji bentrok tanggal)
  penyewa C011  bagus.setiawan@example.com     (menulis ulasan booking B008)
  admin demo    admin.demo@example.com          (http://localhost:5173/admin/masuk)
Lihat isi tabel: psql -d ${DB}  (lihat 17_Demo_Guide.md untuk query per langkah). Ctrl+C untuk berhenti.`);
