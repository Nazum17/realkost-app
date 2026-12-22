/**
 * Middleware autentikasi & otorisasi. Semua pembatasan akses ditegakkan DI SINI (backend),
 * bukan di frontend. Frontend hanya menyembunyikan menu demi kenyamanan.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { env } from '../config/env.js';
import type { AccountType, AdminRole } from '../db/types.js';
import { safeEqual } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { findAccount, type Account } from '../modules/auth/accounts.repository.js';
import { clearSessionCookie, findActiveSession, readSessionToken, revokeSession, type SessionRecord } from '../modules/auth/sessions.js';

export interface AuthContext {
  session: SessionRecord;
  account: Account;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const unauthorized = () => new AppError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.');
export const forbidden = () => new AppError(403, 'FORBIDDEN', 'Kamu tidak punya akses ke fitur ini.');

/**
 * Memuat sesi dari cookie (bila ada). Akun yang ditangguhkan, dihapus, atau terkunci
 * langsung kehilangan sesinya.
 */
export const loadSession: RequestHandler = async (req, res, next) => {
  const token = readSessionToken(req);
  if (!token) return next();
  const session = await findActiveSession(token);
  if (!session) {
    clearSessionCookie(res);
    return next();
  }
  const account = await findAccount(session.accountType, session.accountId);
  if (!account || account.deletedAt || account.status !== 'Active') {
    await revokeSession(session.sessionId, account?.status === 'Suspended' ? 'suspended' : 'admin');
    clearSessionCookie(res);
    return next();
  }
  req.auth = { session, account };
  next();
};

/**
 * Perlindungan CSRF untuk request yang mengubah data:
 *  1. Header Origin (atau Referer) wajib sama dengan origin frontend — berlaku juga sebelum login.
 *  2. Bila ada sesi, header X-CSRF-Token wajib cocok dengan token sesi (synchronizer token).
 * Ditambah cookie SameSite=Lax sebagai lapisan ketiga.
 */
export const csrfProtection: RequestHandler = (req, _res, next) => {
  if (!UNSAFE.has(req.method)) return next();
  const origin = req.get('origin') ?? originFromReferer(req.get('referer'));
  if (origin !== env.CORS_ORIGIN) {
    return next(new AppError(403, 'BAD_ORIGIN', 'Permintaan ditolak karena asal halaman tidak dikenal.'));
  }
  if (req.auth) {
    const header = req.get('x-csrf-token');
    if (!header || !safeEqual(header, req.auth.session.csrfToken)) {
      return next(new AppError(403, 'CSRF_INVALID', 'Sesi keamanan halaman kedaluwarsa. Muat ulang halaman lalu coba lagi.'));
    }
  }
  next();
};

function originFromReferer(referer: string | undefined): string | undefined {
  if (!referer) return undefined;
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}

/** Wajib login sebagai salah satu jenis akun. */
export const requireAccount =
  (...types: AccountType[]): RequestHandler =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(unauthorized());
    if (types.length && !types.includes(req.auth.account.type)) return next(forbidden());
    next();
  };

/** Wajib login sebagai admin dengan salah satu peran. */
export const requireAdmin =
  (...roles: AdminRole[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.auth) return next(unauthorized());
    const a = req.auth.account;
    if (a.type !== 'admin' || !a.role || (roles.length && !roles.includes(a.role))) return next(forbidden());
    next();
  };

/** ID akun yang sedang login. Satu-satunya sumber identitas untuk query data pribadi (anti-IDOR). */
export function currentAccount(req: Request): Account {
  if (!req.auth) throw unauthorized();
  return req.auth.account;
}
