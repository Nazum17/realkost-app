import { pino } from 'pino';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { closeDatabase } from './db/database.js';
import { advanceBookings, startBookingScheduler } from './jobs/booking-scheduler.js';

const app = createApp();
const log = pino({ level: 'info' });

// Kejar status booking yang tertinggal selama server tidur, SEBELUM menerima request pertama.
if (env.BOOKING_SCHEDULER !== 'off') {
  try {
    const r = await advanceBookings();
    log.info({ scheduler: 'booking', phase: 'startup', ...r }, 'Status booking disesuaikan saat start');
  } catch (err) {
    // Database belum siap (mis. Neon sedang bangun): tetap start, interval berikut akan mencoba lagi.
    log.error({ err }, 'Penyesuaian status booking saat start gagal');
  }
}

const server = app.listen(env.PORT, () => {
  console.log(`RealKost API berjalan di http://localhost:${env.PORT}/api/v1/health`);
});

const stopScheduler = env.BOOKING_SCHEDULER === 'off' ? () => undefined : startBookingScheduler(log);

async function shutdown(signal: string) {
  console.log(`${signal} diterima, menutup server…`);
  stopScheduler();
  server.close(async () => {
    await closeDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
