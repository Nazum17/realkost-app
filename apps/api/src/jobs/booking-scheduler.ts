/**
 * Penjadwal status booking berbasis waktu. Memanggil realkost_advance_bookings() (M06):
 * Pending > 48 jam / lewat tanggal mulai → Expired, AwaitingPayment lewat batas bayar → Expired,
 * Confirmed yang sudah sampai tanggal mulai → Active, Active yang sudah lewat tanggal selesai → Completed.
 *
 * Fungsi di database idempotent dan aman dijalankan bersamaan dari beberapa instance
 * (setiap UPDATE hanya menyentuh baris yang statusnya masih memenuhi syarat).
 *
 * Hosting gratis yang "tidur" (Render Free) menghentikan proses saat sepi. Karena itu server.ts
 * menjalankan advanceBookings() SEKALI SEBELUM menerima request: begitu bangun, status booking
 * yang tertinggal langsung dikejar sebelum ada yang membaca. Fungsi database berbasis waktu
 * absolut (now()), jadi tick yang terlambat tetap menghasilkan status yang benar.
 */
import { sql } from 'kysely';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';
import { db } from '../db/database.js';

export interface AdvanceResult {
  expired_requests: number;
  expired_payments: number;
  activated: number;
  completed: number;
}

export async function advanceBookings(): Promise<AdvanceResult> {
  const { rows } = await sql<AdvanceResult>`select * from realkost_advance_bookings()`.execute(db);
  return rows[0] ?? { expired_requests: 0, expired_payments: 0, activated: 0, completed: 0 };
}

/** Sesi & token yang sudah tidak berlaku disimpan 30 hari (untuk penelusuran keamanan), lalu dihapus. */
export const AUTH_RETENTION_DAYS = 30;

export async function cleanupAuthRecords(retentionDays = AUTH_RETENTION_DAYS): Promise<{ sessions: number; tokens: number }> {
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
  const sessions = await db.deleteFrom('auth_session')
    .where((eb) => eb.or([eb('expires_at', '<', cutoff), eb('revoked_at', '<', cutoff)]))
    .executeTakeFirst();
  const tokens = await db.deleteFrom('auth_token')
    .where((eb) => eb.or([eb('expires_at', '<', cutoff), eb('used_at', '<', cutoff)]))
    .executeTakeFirst();
  return { sessions: Number(sessions.numDeletedRows), tokens: Number(tokens.numDeletedRows) };
}

type SchedulerLog = Pick<Logger, 'info' | 'error'>;

export interface MaintenanceDeps {
  advance?: () => Promise<AdvanceResult>;
  cleanup?: () => Promise<{ sessions: number; tokens: number }>;
  now?: () => number;
}

/** Satu putaran pemeliharaan: majukan status booking, dan (bila sudah waktunya) bersihkan sesi/token lama. Tidak pernah melempar. */
function createTick(log: SchedulerLog, cleanupEveryMs: number, deps: MaintenanceDeps = {}) {
  const advance = deps.advance ?? advanceBookings;
  const cleanup = deps.cleanup ?? cleanupAuthRecords;
  const now = deps.now ?? Date.now;
  let lastCleanup = Number.NEGATIVE_INFINITY;
  return async () => {
    try {
      const r = await advance();
      if (r.expired_requests || r.expired_payments || r.activated || r.completed) log.info({ scheduler: 'booking', ...r }, 'Status booking diperbarui');
      if (now() - lastCleanup >= cleanupEveryMs) {
        lastCleanup = now();
        const c = await cleanup();
        if (c.sessions || c.tokens) log.info({ scheduler: 'auth-cleanup', ...c }, 'Sesi/token kedaluwarsa dibersihkan');
      }
    } catch (err) {
      log.error({ err }, 'Penjadwal booking gagal');
    }
  };
}

/** Server biasa (lokal / VM): tick langsung lalu tiap `intervalMs`. */
export function startBookingScheduler(log: SchedulerLog, intervalMs = 60_000, cleanupEveryMs = 3_600_000): () => void {
  const tick = createTick(log, cleanupEveryMs);
  let running = false;
  const guarded = async () => {
    if (running) return;
    running = true;
    try { await tick(); } finally { running = false; }
  };
  void guarded();
  const timer = setInterval(() => void guarded(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * Serverless (Vercel): tidak ada proses yang hidup terus untuk setInterval. Sebagai gantinya, middleware ini
 * menjalankan tick yang sama SEBELUM request diproses, paling sering sekali per `intervalMs` per instance.
 * Request yang datang saat tick berjalan menunggu tick yang sama (tidak ada tick ganda per instance).
 *
 * Akibatnya status booking yang dibaca selalu sudah dikejar paling lambat `intervalMs` — sama dengan
 * jaminan setInterval. Bila tidak ada pengunjung, tidak ada yang perlu dibaca; request pertama berikutnya
 * mengejar ketertinggalan terlebih dulu (fungsi database memakai now(), jadi hasilnya tetap benar).
 * Kegagalan tick dicatat dan request tetap dilayani; pembayaran memeriksa sendiri batas waktunya.
 */
export function createLazyMaintenance(
  log: SchedulerLog,
  intervalMs = 60_000,
  cleanupEveryMs = 3_600_000,
  deps: MaintenanceDeps = {},
): RequestHandler {
  const tick = createTick(log, cleanupEveryMs, deps);
  const now = deps.now ?? Date.now;
  let lastStart = Number.NEGATIVE_INFINITY;
  let inflight: Promise<void> | null = null;
  return (_req, _res, next) => {
    if (!inflight && now() - lastStart >= intervalMs) {
      lastStart = now();
      inflight = tick().finally(() => { inflight = null; });
    }
    if (!inflight) return next();
    inflight.then(() => next(), () => next());
  };
}
