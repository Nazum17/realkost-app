/**
 * Logika autentikasi. Keputusan desain dicatat di docs/decisions/0002-autentikasi.md.
 *
 * Prinsip anti-enumerasi: respons daftar, lupa password, dan kirim ulang verifikasi SELALU sama,
 * baik email terdaftar maupun tidak. Login gagal selalu "Email atau password salah".
 */
import { env } from '../../config/env.js';
import { db } from '../../db/database.js';
import type { AccountType } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { mailer } from '../../lib/mailer.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { isEmailTaken } from '../../lib/pg-errors.js';
import {
  createPublicAccount,
  findAccount,
  findAccountByEmail,
  updateAccount,
  type Account,
  type NewPublicAccount,
} from './accounts.repository.js';
import { createSession, revokeAllSessions } from './sessions.js';
import { consumeToken, issueToken, TOKEN_TTL_MS } from './tokens.js';

// Sama dengan batas per-email di rate limiter: email terdaftar maupun tidak mendapat 429 pada percobaan yang sama.
export const MAX_FAILED_LOGINS = env.AUTH_RATE_LIMIT_PER_EMAIL;
export const LOCK_MS = 15 * 60_000;

const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'Email atau password salah.');
const locked = () => new AppError(429, 'RATE_LIMITED', 'Terlalu banyak percobaan. Coba lagi dalam 15 menit.');
const link = (path: string, token: string) => `${env.CORS_ORIGIN}${path}?token=${encodeURIComponent(token)}`;

// ---------------------------------------------------------------- daftar

export async function register(input: Omit<NewPublicAccount, 'passwordHash'> & { password: string }): Promise<void> {
  // Hash dihitung lebih dulu, apa pun hasilnya, supaya waktu respons email baru vs terdaftar tidak berbeda jauh.
  const passwordHash = await hashPassword(input.password);
  let accountId: string;
  try {
    accountId = await createPublicAccount({ ...input, passwordHash });
  } catch (err) {
    if (!isEmailTaken(err)) throw err;
    // Email sudah dipakai (oleh peran apa pun). Pemilik email diberi tahu; peminta tidak.
    await mailer.send({
      kind: 'register_attempt_existing',
      to: input.email,
      subject: 'Ada yang mencoba mendaftar dengan email kamu',
      text:
        'Seseorang mencoba membuat akun RealKost baru memakai email ini, padahal email ini sudah terdaftar.\n' +
        `Kalau itu kamu, masuk saja di ${env.CORS_ORIGIN}/masuk atau atur ulang password di ${env.CORS_ORIGIN}/lupa-password.\n` +
        'Kalau bukan, abaikan email ini. Akunmu tetap aman.',
    });
    return;
  }
  await sendVerificationEmail(input.type, accountId, input.email);
}

async function sendVerificationEmail(type: AccountType, id: string, email: string) {
  const token = await issueToken(type, id, 'verify_email', TOKEN_TTL_MS.verify_email);
  await mailer.send({
    kind: 'verify_email',
    to: email,
    subject: 'Verifikasi email akun RealKost',
    text: `Buka link ini untuk mengaktifkan akunmu (berlaku 24 jam):\n${link('/verifikasi-email', token)}\n\nKalau kamu tidak mendaftar, abaikan email ini.`,
  });
}

export async function verifyEmail(token: string): Promise<void> {
  const ok = await db.transaction().execute(async (trx) => {
    const t = await consumeToken(trx, token, 'verify_email');
    if (!t || t.accountType === 'admin') return false;
    await updateAccount(t.accountType, t.accountId, { emailVerifiedAt: new Date() }, trx);
    return true;
  });
  if (!ok) throw new AppError(400, 'TOKEN_INVALID', 'Link verifikasi tidak valid atau sudah kedaluwarsa. Minta link baru.');
}

export async function resendVerification(email: string): Promise<void> {
  const a = await findAccountByEmail(email);
  if (!a || a.type === 'admin' || a.deletedAt || a.emailVerifiedAt) return;
  await sendVerificationEmail(a.type, a.id, a.email);
}

// ---------------------------------------------------------------- masuk

interface LoginInput {
  email: string;
  password: string;
  rememberMe: boolean;
  ip: string | undefined;
  userAgent: string | undefined;
}

/**
 * @param area 'public' untuk Customer/Owner, 'admin' untuk Moderator/Super Admin.
 *   Akun admin tidak bisa masuk lewat halaman publik, dan sebaliknya.
 */
export async function login(area: 'public' | 'admin', input: LoginInput) {
  const found = await findAccountByEmail(input.email);
  const account = found && (area === 'admin') === (found.type === 'admin') ? found : undefined;

  if (account?.lockedUntil && account.lockedUntil.getTime() > Date.now()) {
    await verifyPassword(null, input.password); // samakan waktu
    throw locked();
  }

  const valid = await verifyPassword(account?.passwordHash, input.password);
  if (!account || !valid || account.deletedAt) {
    if (account && !account.deletedAt) await registerFailedLogin(account);
    throw invalidCredentials();
  }

  // Password benar: boleh memberi tahu status akun.
  if (account.status === 'Suspended') {
    throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Akun ini sedang ditangguhkan. Hubungi tim RealKost untuk informasi lebih lanjut.');
  }
  if (account.type !== 'admin' && !account.emailVerifiedAt) {
    throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Email belum diverifikasi. Buka link di email pendaftaran, atau minta link baru.');
  }

  await updateAccount(account.type, account.id, { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() });
  const { token, session } = await createSession(account.type, account.id, input);
  return { token, session, account };
}

async function registerFailedLogin(a: Account) {
  const count = a.failedLoginCount + 1;
  if (count >= MAX_FAILED_LOGINS) {
    await updateAccount(a.type, a.id, { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCK_MS) });
  } else {
    await updateAccount(a.type, a.id, { failedLoginCount: count });
  }
}

// ---------------------------------------------------------------- password

export async function forgotPassword(email: string): Promise<void> {
  const a = await findAccountByEmail(email);
  if (!a || a.deletedAt || a.status !== 'Active') return;
  const token = await issueToken(a.type, a.id, 'reset_password', TOKEN_TTL_MS.reset_password);
  await mailer.send({
    kind: 'reset_password',
    to: a.email,
    subject: 'Atur ulang password RealKost',
    text: `Buka link ini untuk membuat password baru (berlaku 30 menit):\n${link('/atur-ulang-password', token)}\n\nKalau kamu tidak meminta ini, abaikan email ini. Password lamamu tetap berlaku.`,
  });
}

/** Undangan admin memakai token reset_password dengan masa berlaku lebih panjang. */
export async function sendAdminInvite(adminId: string, email: string, name: string): Promise<void> {
  const token = await issueToken('admin', adminId, 'reset_password', TOKEN_TTL_MS.admin_invite);
  await mailer.send({
    kind: 'admin_invite',
    to: email,
    subject: 'Undangan akun admin RealKost',
    text: `Halo ${name}, kamu diundang menjadi admin RealKost.\nBuat password-mu lewat link ini (berlaku 48 jam):\n${link('/atur-ulang-password', token)}`,
  });
}

/**
 * Undangan untuk akun pemilik/penyewa yang dibuat Super Admin. Akun dibuat dengan password acak yang tidak
 * diketahui siapa pun; pengguna membuat password sendiri lewat link ini (sekaligus memverifikasi email).
 */
export async function sendAccountInvite(type: 'customer' | 'owner', id: string, email: string, name: string): Promise<void> {
  const token = await issueToken(type, id, 'reset_password', TOKEN_TTL_MS.admin_invite);
  const role = type === 'owner' ? 'pemilik kos' : 'penyewa';
  await mailer.send({
    kind: 'account_invite',
    to: email,
    subject: 'Akun RealKost kamu sudah dibuat',
    text: `Halo ${name}, admin RealKost membuatkan akun ${role} untukmu.\nBuat password-mu lewat link ini (berlaku 48 jam):\n${link('/atur-ulang-password', token)}\n\nKalau kamu tidak merasa meminta akun ini, abaikan email ini.`,
  });
}

export async function resetPassword(token: string, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  const target = await db.transaction().execute(async (trx) => {
    const t = await consumeToken(trx, token, 'reset_password');
    if (!t) return undefined;
    const now = new Date();
    await updateAccount(
      t.accountType,
      t.accountId,
      {
        passwordHash,
        passwordChangedAt: now,
        failedLoginCount: 0,
        lockedUntil: null,
        // Membuka link dari email membuktikan kepemilikan email.
        ...(t.accountType !== 'admin' && { emailVerifiedAt: now }),
      },
      trx,
    );
    return t;
  });
  if (!target) throw new AppError(400, 'TOKEN_INVALID', 'Link atur ulang password tidak valid atau sudah kedaluwarsa. Minta link baru.');
  await revokeAllSessions(target.accountType, target.accountId, 'password_changed');
}

export async function changePassword(account: Account, currentSessionId: string, current: string, next: string) {
  const fresh = await findAccount(account.type, account.id);
  if (!fresh || !(await verifyPassword(fresh.passwordHash, current))) {
    throw new AppError(400, 'INVALID_PASSWORD', 'Password saat ini salah.');
  }
  await updateAccount(account.type, account.id, { passwordHash: await hashPassword(next), passwordChangedAt: new Date() });
  // Perangkat lain keluar; perangkat yang sedang dipakai tetap masuk.
  return revokeAllSessions(account.type, account.id, 'password_changed', currentSessionId);
}
