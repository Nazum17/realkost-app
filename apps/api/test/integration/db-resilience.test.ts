/**
 * Ketahanan koneksi: koneksi idle yang diputus server (mis. Neon menidurkan compute → 57P01)
 * tidak boleh mematikan proses; request berikutnya tetap dilayani dengan koneksi baru.
 */
import { sql } from 'kysely';
import pg from 'pg';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, pool } from '../../src/db/database.js';
import { assertTestDatabase, makeApp } from '../helpers.js';

const app = makeApp();
beforeAll(assertTestDatabase);

describe('Pool database', () => {
  it('koneksi idle yang diterminasi server tidak menjatuhkan proses', async () => {
    // Pastikan ada koneksi idle di pool.
    expect((await request(app).get('/api/v1/health')).status).toBe(200);
    const idleBefore = pool.idleCount;
    expect(idleBefore).toBeGreaterThan(0);

    // Putus koneksi idle milik pool dari koneksi TERPISAH (bukan dari pool, yang akan memakai ulang koneksi idle itu).
    const killer = new pg.Client({ connectionString: process.env.DATABASE_URL, application_name: 'realkost-test-killer' });
    await killer.connect();
    try {
      const { rows } = await killer.query<{ n: number }>(
        `select count(pg_terminate_backend(pid))::int as n from pg_stat_activity
         where datname = current_database() and pid <> pg_backend_pid() and usename = current_user and state = 'idle'
           and application_name = ''`,
      );
      expect(rows[0]!.n).toBeGreaterThan(0);
    } finally {
      await killer.end();
    }
    await new Promise((r) => setTimeout(r, 300));

    // Proses masih hidup dan request berikutnya berhasil (mungkin setelah satu percobaan gagal di koneksi lama).
    let status = 0;
    for (let i = 0; i < 3 && status !== 200; i++) status = (await request(app).get('/api/v1/health')).status;
    expect(status).toBe(200);
    const { rows } = await sql<{ ok: number }>`select 1 as ok`.execute(db);
    expect(rows[0]!.ok).toBe(1);
  });
});
