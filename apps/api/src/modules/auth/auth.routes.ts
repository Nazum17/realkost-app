import { Router, type Request, type Response } from 'express';
import { requireAccount, unauthorized } from '../../middleware/auth.js';
import { createAuthLimiters, type AuthLimits } from '../../middleware/rate-limit.js';
import { toPublicAccount } from './accounts.repository.js';
import {
  EmailOnlySchema,
  LoginSchema,
  RegisterSchema,
  ResetPasswordSchema,
  TokenSchema,
} from './auth.schema.js';
import * as auth from './auth.service.js';
import { clearSessionCookie, revokeAllSessions, revokeSession, setSessionCookie } from './sessions.js';

const GENERIC_REGISTER =
  'Kalau email ini belum terdaftar, akun sudah dibuat dan link verifikasi sudah dikirim. Periksa kotak masuk emailmu.';
const GENERIC_EMAIL_SENT = 'Kalau email ini terdaftar, kami sudah mengirim link ke alamat tersebut.';

export function createAuthRouter(limits?: AuthLimits) {
  const router = Router();
  const { perIp, perEmail, mailPerEmail } = createAuthLimiters(limits);

  router.post('/register', perIp, async (req, res) => {
    const input = RegisterSchema.parse(req.body);
    await auth.register({
      type: input.accountType,
      email: input.email,
      name: input.name,
      phone: input.phone ?? null,
      gender: input.accountType === 'customer' ? (input.gender ?? null) : null,
      password: input.password,
    });
    res.status(202).json({ message: GENERIC_REGISTER });
  });

  const loginHandler = (area: 'public' | 'admin') => async (req: Request, res: Response) => {
    const input = LoginSchema.parse(req.body);
    const { token, session, account } = await auth.login(area, {
      ...input,
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    // Anti fiksasi sesi: sesi lama di browser ini dicabut, diganti sesi baru dengan token baru.
    if (req.auth) await revokeSession(req.auth.session.sessionId, 'rotated');
    setSessionCookie(res, token, session);
    res.json({ account: toPublicAccount(account), csrfToken: session.csrfToken });
  };
  router.post('/login', perIp, perEmail, loginHandler('public'));
  router.post('/admin/login', perIp, perEmail, loginHandler('admin'));

  router.post('/logout', requireAccount(), async (req, res) => {
    await revokeSession(req.auth!.session.sessionId, 'logout');
    clearSessionCookie(res);
    res.status(204).end();
  });

  router.post('/logout-all', requireAccount(), async (req, res) => {
    const { type, id } = req.auth!.account;
    const count = await revokeAllSessions(type, id, 'logout_all');
    clearSessionCookie(res);
    res.json({ revokedSessions: count });
  });

  router.get('/me', (req, res) => {
    if (!req.auth) throw unauthorized();
    res.set('Cache-Control', 'no-store');
    res.json({ account: toPublicAccount(req.auth.account), csrfToken: req.auth.session.csrfToken });
  });

  router.post('/verify-email', perIp, async (req, res) => {
    const { token } = TokenSchema.parse(req.body);
    await auth.verifyEmail(token);
    res.json({ message: 'Email berhasil diverifikasi. Silakan masuk.' });
  });

  router.post('/verify-email/resend', perIp, mailPerEmail, async (req, res) => {
    const { email } = EmailOnlySchema.parse(req.body);
    await auth.resendVerification(email);
    res.status(202).json({ message: GENERIC_EMAIL_SENT });
  });

  router.post('/password/forgot', perIp, mailPerEmail, async (req, res) => {
    const { email } = EmailOnlySchema.parse(req.body);
    await auth.forgotPassword(email);
    res.status(202).json({ message: GENERIC_EMAIL_SENT });
  });

  router.post('/password/reset', perIp, async (req, res) => {
    const { token, password } = ResetPasswordSchema.parse(req.body);
    await auth.resetPassword(token, password);
    clearSessionCookie(res);
    res.json({ message: 'Password berhasil diganti. Semua perangkat sudah dikeluarkan; silakan masuk lagi.' });
  });

  return router;
}
