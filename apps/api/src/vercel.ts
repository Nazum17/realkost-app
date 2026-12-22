/**
 * Entri serverless untuk Vercel (Functions, runtime Node.js). Dipanggil oleh api/index.js setelah build.
 *
 * Bedanya dengan server.ts (server biasa untuk lokal/VM):
 *  - tidak ada app.listen(): Vercel memanggil aplikasi Express langsung sebagai handler (req, res);
 *  - tidak ada setInterval: status booking dimajukan oleh middleware "malas" sebelum request diproses
 *    (paling sering sekali per menit per instance) — lihat jobs/booking-scheduler.ts;
 *  - tidak ada penanganan SIGTERM: siklus hidup instance diatur platform.
 * Semua logika lain (autentikasi, sesi, CSRF, booking, upload, email, webhook) memakai createApp() yang sama.
 */
import { pino } from 'pino';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { createLazyMaintenance } from './jobs/booking-scheduler.js';

const log = pino({ level: 'info' });

const app = createApp({
  maintenance: env.BOOKING_SCHEDULER === 'off' ? undefined : createLazyMaintenance(log),
});

export default app;
