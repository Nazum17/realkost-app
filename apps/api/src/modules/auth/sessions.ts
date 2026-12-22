/**
 * Sesi login di server (tabel auth_session).
 * Cookie berisi token acak 256-bit; database hanya menyimpan SHA-256-nya.
 */
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import { isProduction } from '../../config/env.js';
import { db } from '../../db/database.js';
import type { AccountType, SessionRevokeReason } from '../../db/types.js';
import { randomToken, sha256 } from '../../lib/crypto.js';

/** __Host- memaksa Secure + Path=/ + tanpa Domain (hanya di HTTPS/produksi). */
export const SESSION_COOKIE = isProduction ? '__Host-rk_session' : 'rk_session';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Batas waktu per jenis akun (keputusan K5, docs/decisions/0002-autentikasi.md). */
export const SESSION_POLICY = {
  public: { idleMs: 7 * DAY, absoluteMs: 1 * DAY, rememberAbsoluteMs: 30 * DAY },
  admin: { idleMs: 30 * 60_000, absoluteMs: 8 * HOUR, rememberAbsoluteMs: 8 * HOUR },
} as const;

const policyFor = (type: AccountType) => (type === 'admin' ? SESSION_POLICY.admin : SESSION_POLICY.public);

/** last_seen_at hanya diperbarui bila sudah lewat 1 menit, supaya tidak menulis di setiap request. */
const TOUCH_INTERVAL_MS = 60_000;

export interface SessionRecord {
  sessionId: string;
  accountType: AccountType;
  accountId: string;
  csrfToken: string;
  expiresAt: Date;
  rememberMe: boolean;
}

export async function createSession(
  type: AccountType,
  id: string,
  opts: { rememberMe: boolean; ip: string | undefined; userAgent: string | undefined },
): Promise<{ token: string; session: SessionRecord }> {
  const policy = policyFor(type);
  const rememberMe = type === 'admin' ? false : opts.rememberMe;
  const token = randomToken();
  const csrfToken = randomToken();
  const expiresAt = new Date(Date.now() + (rememberMe ? policy.rememberAbsoluteMs : policy.absoluteMs));
  const row = await db
    .insertInto('auth_session')
    .values({
      token_hash: sha256(token),
      csrf_token: csrfToken,
      account_type: type,
      account_id: id,
      remember_me: rememberMe,
      expires_at: expiresAt,
      ip_address: opts.ip ?? null,
      user_agent: opts.userAgent?.slice(0, 400) ?? null,
    })
    .returning('session_id')
    .executeTakeFirstOrThrow();
  return { token, session: { sessionId: row.session_id, accountType: type, accountId: id, csrfToken, expiresAt, rememberMe } };
}

/** Sesi aktif dari token cookie: belum dicabut, belum kedaluwarsa, dan belum melewati batas idle. */
export async function findActiveSession(token: string): Promise<SessionRecord | undefined> {
  const row = await db
    .selectFrom('auth_session')
    .select(['session_id', 'account_type', 'account_id', 'csrf_token', 'expires_at', 'last_seen_at', 'remember_me'])
    .where('token_hash', '=', sha256(token))
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', sql<Date>`now()`)
    .executeTakeFirst();
  if (!row) return undefined;

  const now = Date.now();
  if (now - row.last_seen_at.getTime() > policyFor(row.account_type).idleMs) return undefined;
  if (now - row.last_seen_at.getTime() > TOUCH_INTERVAL_MS) {
    await db.updateTable('auth_session').set({ last_seen_at: new Date() }).where('session_id', '=', row.session_id).execute();
  }
  return {
    sessionId: row.session_id,
    accountType: row.account_type,
    accountId: row.account_id,
    csrfToken: row.csrf_token,
    expiresAt: row.expires_at,
    rememberMe: row.remember_me,
  };
}

export async function revokeSession(sessionId: string, reason: SessionRevokeReason): Promise<void> {
  await db
    .updateTable('auth_session')
    .set({ revoked_at: new Date(), revoke_reason: reason })
    .where('session_id', '=', sessionId)
    .where('revoked_at', 'is', null)
    .execute();
}

/** Mencabut semua sesi sebuah akun, kecuali (opsional) satu sesi. */
export async function revokeAllSessions(type: AccountType, id: string, reason: SessionRevokeReason, exceptSessionId?: string) {
  let q = db
    .updateTable('auth_session')
    .set({ revoked_at: new Date(), revoke_reason: reason })
    .where('account_type', '=', type)
    .where('account_id', '=', id)
    .where('revoked_at', 'is', null);
  if (exceptSessionId) q = q.where('session_id', '<>', exceptSessionId);
  const res = await q.executeTakeFirst();
  return Number(res.numUpdatedRows);
}

export async function listActiveSessions(type: AccountType, id: string) {
  return db
    .selectFrom('auth_session')
    .select(['session_id', 'created_at', 'last_seen_at', 'expires_at', 'user_agent', 'ip_address', 'remember_me'])
    .where('account_type', '=', type)
    .where('account_id', '=', id)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', sql<Date>`now()`)
    .orderBy('last_seen_at', 'desc')
    .execute();
}

export function setSessionCookie(res: Response, token: string, session: SessionRecord) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    // Tanpa "ingat saya": cookie sesi browser (hilang saat browser ditutup). Server tetap membatasi waktunya.
    ...(session.rememberMe && { expires: session.expiresAt }),
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/' });
}

export const readSessionToken = (req: Request): string | undefined => {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE];
  return typeof v === 'string' && v.length >= 40 && v.length <= 64 ? v : undefined;
};
