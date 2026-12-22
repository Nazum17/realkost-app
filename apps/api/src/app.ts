import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import { env, trustProxyHops } from './config/env.js';
import { db } from './db/database.js';
import { sql } from 'kysely';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { csrfProtection, loadSession } from './middleware/auth.js';
import type { AuthLimits } from './middleware/rate-limit.js';
import type { RequestHandler } from 'express';
import { listingsRouter } from './modules/listings/listings.routes.js';
import { metaRouter } from './modules/meta/meta.routes.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { accountRouter } from './modules/account/account.routes.js';
import { customerRouter } from './modules/customer/customer.routes.js';
import { ownerRouter } from './modules/owner/owner.routes.js';
import { adminOpsRouter } from './modules/admin/admin-ops.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { propertyRouter } from './modules/property/property.routes.js';
import { moderationRouter } from './modules/moderation/moderation.routes.js';
import { paymentWebhookRouter } from './modules/payment/payment.routes.js';
import { photoStorage, UPLOAD_ROOT } from './lib/uploads.js';
import { requireProxySecret } from './middleware/proxy-secret.js';

export interface AppOptions {
  /** Batas rate limit autentikasi; tes memakai nilai sendiri agar skenario saling terpisah. */
  authLimits?: AuthLimits;
  /**
   * Dijalankan sebelum setiap request /api (setelah pemeriksaan proxy). Dipakai entri serverless (src/vercel.ts)
   * untuk penjadwal status booking "malas"; server biasa memakai setInterval di server.ts.
   */
  maintenance?: RequestHandler;
}

export function createApp(options: AppOptions = {}) {
  const app = express();

  app.disable('x-powered-by');
  // Jumlah hop proxy tepercaya (TRUST_PROXY). 0 = abaikan X-Forwarded-For sepenuhnya.
  app.set('trust proxy', trustProxyHops > 0 ? trustProxyHops : false);

  app.use(
    pinoHttp({
      genReqId: (req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Jangan pernah mencatat cookie / header otorisasi / token CSRF.
      redact: [
        'req.headers.cookie',
        'req.headers.authorization',
        'req.headers["x-csrf-token"]',
        'req.headers["x-proxy-secret"]',
        // Posisi penyewa (fitur kos terdekat) tidak boleh masuk log.
        'req.headers["x-realkost-near"]',
        'res.headers["set-cookie"]',
      ],
      level: env.NODE_ENV === 'test' ? 'silent' : 'info',
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(requireProxySecret(env.PROXY_SECRET));
  if (options.maintenance) app.use('/api', options.maintenance);
  // Foto listing (sudah di-encode ulang ke WebP). Nama file UUID → aman di-cache permanen.
  // Hanya untuk driver lokal; driver cloudinary menyajikan foto langsung dari CDN-nya.
  if (photoStorage.name === 'local') {
    app.use('/uploads', express.static(UPLOAD_ROOT, { index: false, dotfiles: 'deny', immutable: true, maxAge: '365d', redirect: false }));
  }
  app.use('/uploads', (_req, res) => { res.status(404).end(); });

  // Webhook pembayaran: dipanggil server Midtrans, bukan browser → di luar sesi & CSRF; dibuktikan dengan signature.
  app.use('/api/v1/payments', paymentWebhookRouter);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Sesi dibaca untuk semua request /api; CSRF dicek setelah status sesi diketahui.
  app.use('/api', loadSession, csrfProtection);

  app.get('/api/v1/health', async (_req, res) => {
    await sql`select 1`.execute(db);
    res.json({ status: 'ok', database: 'connected' });
  });

  app.use('/api/v1/listings', listingsRouter);
  app.use('/api/v1/meta', metaRouter);
  app.use('/api/v1/auth', createAuthRouter(options.authLimits));
  app.use('/api/v1/account', accountRouter);
  app.use('/api/v1/customer', customerRouter);
  app.use('/api/v1/owner/listings', propertyRouter);
  app.use('/api/v1/owner', ownerRouter);
  app.use('/api/v1/admin/moderation', moderationRouter);
  app.use('/api/v1/admin', adminOpsRouter);
  app.use('/api/v1/admin', adminRouter);

  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}
