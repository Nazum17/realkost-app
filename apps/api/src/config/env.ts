import 'dotenv/config';
import { z } from 'zod';

/**
 * Semua konfigurasi dibaca dari environment dan divalidasi saat start.
 * Aplikasi menolak berjalan bila konfigurasi wajib tidak ada — lebih baik gagal di awal
 * daripada berjalan dengan nilai default yang tidak aman.
 *
 * Daftar lengkap + nilai per lingkungan: apps/api/.env.example dan docs/quality/FREE_DEPLOYMENT_COMPATIBILITY.md.
 */
const optionalSecret = (min: number) =>
  z.preprocess((v) => (v === '' ? undefined : v), z.string().min(min).optional());

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z
      .string({ error: 'DATABASE_URL wajib diisi (lihat apps/api/.env.example)' })
      .url()
      .refine((v) => v.startsWith('postgres://') || v.startsWith('postgresql://'), 'DATABASE_URL harus URL PostgreSQL'),
    /** Origin frontend. Dipakai untuk CORS, pengecekan Origin (CSRF), dan link di email. */
    CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
    /** Koneksi maksimum per proses. Serverless (banyak instance kecil) memakai nilai kecil, mis. 3; pooler Neon menampung sisanya. */
    DB_POOL_MAX: z.coerce.number().int().min(1).max(20).default(10),

    /**
     * Jumlah proxy tepercaya di depan Express (untuk req.ip & rate limit).
     * Lokal = 0. Vercel = 1 (edge Vercel). IP pengguna yang sebenarnya dikirim proxy Cloudflare lewat
     * X-RealKost-Client-IP dan hanya dipercaya setelah PROXY_SECRET cocok (middleware/proxy-secret.ts).
     */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).optional(),
    /**
     * Rahasia bersama antara proxy frontend (Cloudflare Pages Function) dan API. Bila diisi, request /api
     * tanpa header X-Proxy-Secret yang cocok ditolak — mencegah akses langsung ke URL backend yang
     * memalsukan X-Forwarded-For. Health check dan webhook (bersignature) dikecualikan.
     */
    PROXY_SECRET: optionalSecret(32),

    /** outbox: file JSON di apps/api/var/outbox (dev). memory: di memori (tes). brevo: Brevo HTTP API (produksi). */
    MAIL_TRANSPORT: z.enum(['outbox', 'memory', 'brevo']).default('outbox'),
    BREVO_API_KEY: optionalSecret(20),
    MAIL_FROM_EMAIL: z.preprocess((v) => (v === '' ? undefined : v), z.string().email().optional()),
    MAIL_FROM_NAME: z.string().min(1).max(60).default('RealKost'),

    /** Batas percobaan per IP untuk endpoint autentikasi per 15 menit. */
    AUTH_RATE_LIMIT_PER_IP: z.coerce.number().int().positive().default(30),
    /** Batas percobaan login GAGAL per email per 15 menit. Sama dengan ambang penguncian akun (anti-enumerasi). */
    AUTH_RATE_LIMIT_PER_EMAIL: z.coerce.number().int().positive().default(5),

    /** local: disk (apps/api/var/uploads) — hanya dev/tes. cloudinary: penyimpanan persisten untuk hosting. */
    STORAGE_DRIVER: z.enum(['local', 'cloudinary']).default('local'),
    /** Folder foto untuk driver local. Default: apps/api/var/uploads. */
    UPLOAD_DIR: z.string().min(1).optional(),
    CLOUDINARY_CLOUD_NAME: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[a-z0-9_-]{2,64}$/i).optional()),
    CLOUDINARY_API_KEY: optionalSecret(6),
    CLOUDINARY_API_SECRET: optionalSecret(10),
    CLOUDINARY_FOLDER: z.string().regex(/^[a-z0-9_-]{1,40}$/i).default('realkost'),
    /** Batas unggahan per request (default disesuaikan untuk instance gratis ±512 MB RAM). */
    UPLOAD_MAX_FILES: z.coerce.number().int().min(1).max(10).default(4),
    UPLOAD_MAX_MB: z.coerce.number().int().min(1).max(10).default(5),

    /**
     * disabled: tanpa pembayaran online (default).
     * demo: pembayaran SIMULASI untuk demo kuliah — tidak ada uang/penyedia; wajib tanpa kunci Midtrans.
     * midtrans_sandbox: Midtrans SANDBOX (uang palsu). Produksi Midtrans tidak didukung kode ini.
     */
    PAYMENT_MODE: z.enum(['disabled', 'demo', 'midtrans_sandbox']).default('disabled'),
    MIDTRANS_SERVER_KEY: optionalSecret(10),
    MIDTRANS_CLIENT_KEY: optionalSecret(10),
    MIDTRANS_IS_PRODUCTION: z
      .enum(['true', 'false'])
      .default('false')
      .refine((v) => v === 'false', 'Pembayaran produksi belum disetujui. MIDTRANS_IS_PRODUCTION harus false.'),
    /** Penjadwal status booking (kedaluwarsa, aktif, selesai) + pembersihan sesi. Dimatikan di tes. */
    BOOKING_SCHEDULER: z.enum(['on', 'off']).optional(),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });

    if (v.MAIL_TRANSPORT === 'brevo' && (!v.BREVO_API_KEY || !v.MAIL_FROM_EMAIL)) {
      issue('MAIL_TRANSPORT', 'MAIL_TRANSPORT=brevo butuh BREVO_API_KEY dan MAIL_FROM_EMAIL.');
    }
    if (v.STORAGE_DRIVER === 'cloudinary' && (!v.CLOUDINARY_CLOUD_NAME || !v.CLOUDINARY_API_KEY || !v.CLOUDINARY_API_SECRET)) {
      issue('STORAGE_DRIVER', 'STORAGE_DRIVER=cloudinary butuh CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, dan CLOUDINARY_API_SECRET.');
    }
    if (v.PAYMENT_MODE === 'midtrans_sandbox' && !v.MIDTRANS_SERVER_KEY) {
      issue('PAYMENT_MODE', 'PAYMENT_MODE=midtrans_sandbox butuh MIDTRANS_SERVER_KEY (kunci SANDBOX).');
    }
    if (v.PAYMENT_MODE !== 'midtrans_sandbox' && (v.MIDTRANS_SERVER_KEY || v.MIDTRANS_CLIENT_KEY)) {
      // Mencegah kunci Midtrans "menempel" di lingkungan demo/disabled tanpa disadari.
      issue('PAYMENT_MODE', 'Kunci Midtrans hanya boleh diisi bila PAYMENT_MODE=midtrans_sandbox.');
    }

    if (v.NODE_ENV === 'production') {
      if (v.MAIL_TRANSPORT !== 'brevo') issue('MAIL_TRANSPORT', 'Produksi butuh pengirim email sungguhan (MAIL_TRANSPORT=brevo).');
      if (v.STORAGE_DRIVER !== 'cloudinary') issue('STORAGE_DRIVER', 'Produksi butuh penyimpanan foto persisten (STORAGE_DRIVER=cloudinary).');
      const origin = new URL(v.CORS_ORIGIN);
      if (origin.protocol !== 'https:' || ['localhost', '127.0.0.1'].includes(origin.hostname)) {
        issue('CORS_ORIGIN', 'Produksi butuh CORS_ORIGIN https publik (bukan localhost).');
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

/** Parser murni (bisa diuji). Mengembalikan daftar masalah tanpa mencetak nilai env. */
export function parseEnv(source: Record<string, string | undefined>) {
  const parsed = EnvSchema.safeParse(source);
  if (parsed.success) return { ok: true as const, env: parsed.data };
  return { ok: false as const, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
}

const result = parseEnv(process.env);
if (!result.ok) {
  // Sengaja tidak mencetak nilai env supaya rahasia tidak bocor ke log.
  console.error(`Konfigurasi tidak valid:\n${result.issues.map((i) => `  - ${i}`).join('\n')}`);
  process.exit(1);
}

export const env: Env = result.env;
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
/** Default: 1 hop di produksi (hosting di belakang load balancer), 0 di lokal. */
export const trustProxyHops = env.TRUST_PROXY ?? (isProduction ? 1 : 0);
