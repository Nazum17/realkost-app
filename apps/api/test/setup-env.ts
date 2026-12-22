// Dijalankan sebelum modul aplikasi dimuat. dotenv tidak menimpa variabel yang sudah ada.
import { existsSync, readFileSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.MAIL_TRANSPORT = 'memory';
process.env.BOOKING_SCHEDULER = 'off';
// Kunci palsu KHUSUS TES untuk menghitung/memverifikasi signature webhook. Bukan kunci Midtrans sungguhan;
// panggilan HTTP keluar ke Midtrans diganti gateway tiruan di tes pembayaran.
process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-TEST-ONLY-not-a-real-key';
process.env.MIDTRANS_CLIENT_KEY = 'SB-Mid-client-TEST-ONLY-not-a-real-key';
process.env.PAYMENT_MODE = 'midtrans_sandbox';
// Foto hasil tes ditulis ke folder terpisah lalu dihapus.
process.env.STORAGE_DRIVER = 'local';
process.env.UPLOAD_DIR = 'var/test-uploads';

/**
 * Tes integrasi menulis ke database, jadi SELALU diarahkan ke database uji sekali pakai
 * (realkost_test, disiapkan `npm run test:prepare`), tidak pernah ke realkost_dev.
 * TEST_DATABASE_URL bisa diset untuk memakai database uji lain (mis. realkost_clean_test).
 */
function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const line = existsSync('.env')
    ? readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='))
    : undefined;
  const base = process.env.DATABASE_URL ?? line?.slice('DATABASE_URL='.length).trim();
  if (!base) throw new Error('DATABASE_URL tidak ditemukan untuk menurunkan URL database uji.');
  const u = new URL(base);
  u.pathname = '/realkost_test';
  return u.toString();
}
process.env.DATABASE_URL = testDatabaseUrl();
/**
 * Profil data: realkost_test = salinan realkost_dev (ada akun dummy hasil seed & listing lama dari dump asli);
 * realkost_clean_test = hasil bootstrap bersih (tanpa data lama). Tes yang memang memeriksa data lama
 * hanya berjalan di profil "legacy" dan dilewati (dengan alasan tertulis) di profil "clean".
 */
process.env.TEST_DB_PROFILE = new URL(process.env.DATABASE_URL).pathname === '/realkost_clean_test' ? 'clean' : 'legacy';
