import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, RequestHandler } from 'express';

/**
 * Bila PROXY_SECRET diisi, request harus datang lewat proxy frontend (Cloudflare Pages Function)
 * yang menambahkan header X-Proxy-Secret. Akses langsung ke URL backend ditolak 403 sehingga:
 *  - IP klien tidak bisa dipalsukan untuk mengakali rate limit per IP;
 *  - cookie sesi hanya pernah dipakai lewat origin frontend.
 * Health check (pemantauan / bangun dari tidur) dan webhook bersignature dikecualikan.
 *
 * IP klien: di Vercel, X-Forwarded-For ditimpa platform dengan IP yang MENGHUBUNGI Vercel — yaitu
 * server Cloudflare, bukan pengguna. Karena itu proxy mengirim IP asli (dari CF-Connecting-IP, yang
 * diisi Cloudflare dan tidak bisa diatur browser) di header X-RealKost-Client-IP. Header itu HANYA
 * dipercaya setelah rahasia proxy terbukti cocok; di jalur lain (dev tanpa rahasia, health, webhook)
 * header selalu dibuang sehingga tidak ada yang bisa menyuntikkan IP palsu.
 */
export const PROXY_SECRET_HEADER = 'x-proxy-secret';
export const CLIENT_IP_HEADER = 'x-realkost-client-ip';
const EXEMPT = [/^\/api\/v1\/health$/, /^\/api\/v1\/payments\/midtrans\/notification$/];

/** IP dari proxy tepercaya menggantikan req.ip (dipakai rate limit & catatan sesi). Nilai tidak valid diabaikan. */
function applyTrustedClientIp(req: Request, raw: unknown): void {
  const ip = typeof raw === 'string' ? raw.trim() : '';
  if (ip.length <= 45 && isIP(ip)) {
    Object.defineProperty(req, 'ip', { value: ip, configurable: true, enumerable: true, writable: false });
  }
}

export function requireProxySecret(secret: string | undefined): RequestHandler {
  if (!secret) {
    return (req, _res, next) => {
      delete req.headers[CLIENT_IP_HEADER];
      next();
    };
  }
  const expected = Buffer.from(secret);
  return (req, res, next) => {
    const claimedIp = req.headers[CLIENT_IP_HEADER];
    delete req.headers[CLIENT_IP_HEADER];
    if (EXEMPT.some((re) => re.test(req.path))) {
      delete req.headers[PROXY_SECRET_HEADER];
      return next();
    }
    const got = Buffer.from(String(req.headers[PROXY_SECRET_HEADER] ?? ''));
    if (got.length === expected.length && timingSafeEqual(got, expected)) {
      // Jangan teruskan rahasia ke log / handler berikutnya.
      delete req.headers[PROXY_SECRET_HEADER];
      applyTrustedClientIp(req, claimedIp);
      return next();
    }
    res.status(403).json({ error: { code: 'DIRECT_ACCESS_FORBIDDEN', message: 'Akses langsung ke server API tidak diizinkan.' } });
  };
}
