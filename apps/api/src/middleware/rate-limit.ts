import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import type { Request, RequestHandler } from 'express';
import { env } from '../config/env.js';

const WINDOW_MS = 15 * 60_000;
const message = { error: { code: 'RATE_LIMITED', message: 'Terlalu banyak percobaan. Coba lagi dalam 15 menit.' } };

/**
 * Pembatas di memori proses (cukup untuk satu instance; dicatat di docs/decisions/0002).
 * Saat deploy multi-instance, store perlu dipindah ke penyimpanan bersama.
 */
export interface AuthLimits {
  perIp?: number;
  perEmail?: number;
  /** Email keluar (lupa password, kirim ulang verifikasi) per alamat per 15 menit. */
  mailPerEmail?: number;
}

const emailKey = (req: Request) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 100) : '';
  return email ? `email:${email}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
};

export function createAuthLimiters(opts?: AuthLimits) {
  const perIp: RequestHandler = rateLimit({
    windowMs: WINDOW_MS,
    limit: opts?.perIp ?? env.AUTH_RATE_LIMIT_PER_IP,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message,
  });

  /** Per email (berlaku sama untuk email terdaftar maupun tidak, agar tidak membocorkan keberadaan akun). */
  const perEmail: RequestHandler = rateLimit({
    windowMs: WINDOW_MS,
    limit: opts?.perEmail ?? env.AUTH_RATE_LIMIT_PER_EMAIL,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message,
    // Hanya percobaan gagal yang dihitung, supaya pengguna sah tidak ikut terkunci.
    skipSuccessfulRequests: true,
    keyGenerator: emailKey,
  });

  /**
   * Endpoint yang mengirim email selalu menjawab 202 (anti-enumerasi), jadi semua permintaan dihitung.
   * Mencegah kotak masuk seseorang dibanjiri email dari RealKost.
   */
  const mailPerEmail: RequestHandler = rateLimit({
    windowMs: WINDOW_MS,
    limit: opts?.mailPerEmail ?? 3,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message,
    keyGenerator: emailKey,
  });

  return { perIp, perEmail, mailPerEmail };
}
