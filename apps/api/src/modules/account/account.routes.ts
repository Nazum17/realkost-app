/** Manajemen akun milik sendiri. Semua query memakai ID akun dari sesi, tidak pernah dari URL. */
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../../db/database.js';
import { currentAccount, requireAccount } from '../../middleware/auth.js';
import { AppError, notFound } from '../../lib/errors.js';
import { ACCEPTED_MIME, AVATAR_MAX_BYTES, AVATAR_MAX_MB, removeStoredAvatar, storeAvatar } from '../../lib/uploads.js';
import { findAccount, setCustomerAvatar, toPublicAccount, updateAccount } from '../auth/accounts.repository.js';
import { ChangePasswordSchema, ProfileSchema } from '../auth/auth.schema.js';
import { changePassword } from '../auth/auth.service.js';
import { listActiveSessions, revokeSession } from '../auth/sessions.js';

export const accountRouter = Router();
accountRouter.use(requireAccount());

accountRouter.get('/profile', (req, res) => {
  res.json({ account: toPublicAccount(currentAccount(req)) });
});

accountRouter.patch('/profile', async (req, res) => {
  const me = currentAccount(req);
  const input = ProfileSchema.parse(req.body);
  await updateAccount(me.type, me.id, {
    ...(input.name !== undefined && { name: input.name }),
    // Admin tidak punya kolom telepon/gender.
    ...(me.type !== 'admin' && input.phone !== undefined && { phone: input.phone }),
    ...(me.type === 'customer' && input.gender !== undefined && { gender: input.gender }),
  });
  const fresh = await findAccount(me.type, me.id);
  res.json({ account: toPublicAccount(fresh!) });
});

// ---- Foto profil penyewa. Selalu akun dari sesi: tidak ada ID di URL, jadi tidak bisa mengubah profil orang lain.
const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AVATAR_MAX_BYTES, files: 1, fields: 0, parts: 1 },
  fileFilter: (_req, file, cb) => {
    // MIME dari klien hanya saringan awal; isi file tetap diperiksa & di-encode ulang oleh sharp.
    if (ACCEPTED_MIME.has(file.mimetype)) cb(null, true);
    else cb(new AppError(400, 'UPLOAD_INVALID', 'Format foto tidak didukung. Gunakan JPG, PNG, WebP, atau AVIF.'));
  },
}).single('avatar');

const onlyCustomer = (req: Request, _res: Response, next: NextFunction) => {
  if (currentAccount(req).type !== 'customer') {
    next(new AppError(403, 'FORBIDDEN', 'Foto profil hanya tersedia untuk akun penyewa.'));
  } else next();
};

const receiveAvatar = (req: Request, res: Response, next: NextFunction) => {
  avatarUpload(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      next(new AppError(413, 'UPLOAD_INVALID', `Ukuran foto maksimal ${AVATAR_MAX_MB} MB.`));
    } else next(err);
  });
};

/** File lama dihapus setelah database berubah; kalau gagal cukup dicatat (database sudah benar). */
async function discardOldAvatar(key: string | null) {
  await removeStoredAvatar(key).catch((err: unknown) => console.warn(`[avatar] gagal menghapus foto lama: ${err instanceof Error ? err.message : String(err)}`));
}

accountRouter.post('/avatar', onlyCustomer, receiveAvatar, async (req, res) => {
  const me = currentAccount(req);
  if (!req.file) throw new AppError(400, 'UPLOAD_INVALID', 'Pilih satu foto untuk diunggah.');
  const stored = await storeAvatar(me.id, req.file.buffer);
  let oldKey: string | null;
  try {
    oldKey = await setCustomerAvatar(me.id, { url: stored.url, key: stored.storageKey });
  } catch (err) {
    await removeStoredAvatar(stored.storageKey).catch(() => undefined);
    throw err;
  }
  await discardOldAvatar(oldKey);
  const fresh = await findAccount(me.type, me.id);
  res.json({ account: toPublicAccount(fresh!) });
});

accountRouter.delete('/avatar', onlyCustomer, async (req, res) => {
  const me = currentAccount(req);
  await discardOldAvatar(await setCustomerAvatar(me.id, null));
  const fresh = await findAccount(me.type, me.id);
  res.json({ account: toPublicAccount(fresh!) });
});

accountRouter.post('/password', async (req, res) => {
  const me = currentAccount(req);
  const { currentPassword, newPassword } = ChangePasswordSchema.parse(req.body);
  const signedOut = await changePassword(me, req.auth!.session.sessionId, currentPassword, newPassword);
  res.json({ message: 'Password berhasil diganti.', signedOutSessions: signedOut });
});

accountRouter.get('/sessions', async (req, res) => {
  const me = currentAccount(req);
  const rows = await listActiveSessions(me.type, me.id);
  res.set('Cache-Control', 'no-store');
  res.json({
    sessions: rows.map((s) => ({
      id: s.session_id,
      current: s.session_id === req.auth!.session.sessionId,
      createdAt: s.created_at.toISOString(),
      lastSeenAt: s.last_seen_at.toISOString(),
      expiresAt: s.expires_at.toISOString(),
      userAgent: s.user_agent,
      rememberMe: s.remember_me,
    })),
  });
});

accountRouter.delete('/sessions/:id', async (req, res) => {
  const me = currentAccount(req);
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) throw notFound('Sesi');
  // Hanya sesi milik akun ini; sesi orang lain dijawab 404 (tidak mengungkap keberadaannya).
  const own = await db
    .selectFrom('auth_session')
    .select('session_id')
    .where('session_id', '=', id.data)
    .where('account_type', '=', me.type)
    .where('account_id', '=', me.id)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (!own) throw notFound('Sesi');
  await revokeSession(own.session_id, 'logout');
  res.status(204).end();
});
