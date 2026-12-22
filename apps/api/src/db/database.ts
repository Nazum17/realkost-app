import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { env } from '../config/env.js';
import type { Database } from './types.js';

// numeric → number (harga Rupiah numeric(12,2); aman di Number hingga 2^53).
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number.parseFloat(v));
// bigint (hasil count) → number.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number.parseInt(v, 10));
// date → string apa adanya ('YYYY-MM-DD') supaya tidak bergeser zona waktu.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  idleTimeoutMillis: 30_000,
  // Neon Free menidurkan compute saat sepi; koneksi pertama setelahnya bisa butuh beberapa detik.
  connectionTimeoutMillis: 10_000,
});

/**
 * Koneksi IDLE di pool bisa diputus dari sisi server (Neon menidurkan compute, restart database,
 * pg_terminate_backend → kode 57P01). Tanpa listener ini, node-pg memancarkan 'error' yang tidak
 * ditangani dan seluruh proses API mati. Koneksi rusak sudah dibuang pool; request berikutnya
 * membuka koneksi baru. Pesan saja yang dicatat (tanpa connection string).
 */
pool.on('error', (err: Error & { code?: string }) => {
  console.error(`[db] koneksi idle terputus (${err.code ?? 'unknown'}): ${err.message}`);
});

export const db = new Kysely<Database>({
  dialect: new PostgresDialect({ pool }),
});

export async function closeDatabase(): Promise<void> {
  await db.destroy();
}
