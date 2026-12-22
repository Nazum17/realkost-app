import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createLazyMaintenance } from './booking-scheduler.js';

const zero = { expired_requests: 0, expired_payments: 0, activated: 0, completed: 0 };
const quietLog = { info: vi.fn(), error: vi.fn() };

function setup(opts: { advance?: () => Promise<typeof zero>; intervalMs?: number } = {}) {
  let clock = 1_000_000;
  const order: string[] = [];
  const advance = vi.fn(opts.advance ?? (async () => { order.push('advance'); return zero; }));
  const cleanup = vi.fn(async () => ({ sessions: 0, tokens: 0 }));
  const app = express()
    .use(createLazyMaintenance(quietLog, opts.intervalMs ?? 60_000, 3_600_000, { advance, cleanup, now: () => clock }))
    .get('/x', (_req, res) => { order.push('handler'); res.send('ok'); });
  return { app, advance, cleanup, order, tick: (ms: number) => { clock += ms; } };
}

describe('createLazyMaintenance (penjadwal serverless)', () => {
  it('request pertama menjalankan status booking SEBELUM handler', async () => {
    const s = setup();
    expect((await request(s.app).get('/x')).status).toBe(200);
    expect(s.order).toEqual(['advance', 'handler']);
    expect(s.cleanup).toHaveBeenCalledOnce();
  });

  it('paling sering sekali per interval per instance; berjalan lagi setelah interval lewat', async () => {
    const s = setup();
    await request(s.app).get('/x');
    s.tick(59_000);
    await request(s.app).get('/x');
    expect(s.advance).toHaveBeenCalledTimes(1);
    s.tick(1_000);
    await request(s.app).get('/x');
    expect(s.advance).toHaveBeenCalledTimes(2);
    expect(s.cleanup).toHaveBeenCalledTimes(1); // pembersihan sesi hanya tiap jam
  });

  it('request bersamaan menunggu tick yang sama (tidak ada tick ganda)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const s = setup({ advance: async () => { await gate; return zero; } });
    const pending = [request(s.app).get('/x'), request(s.app).get('/x'), request(s.app).get('/x')].map((r) => r.then((x) => x));
    await new Promise((r) => setTimeout(r, 50));
    release();
    const results = await Promise.all(pending);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(s.advance).toHaveBeenCalledTimes(1);
  });

  it('kegagalan database dicatat dan request tetap dilayani', async () => {
    const log = { info: vi.fn(), error: vi.fn() };
    const app = express()
      .use(createLazyMaintenance(log, 60_000, 3_600_000, { advance: async () => { throw new Error('db tidur'); }, cleanup: async () => ({ sessions: 0, tokens: 0 }) }))
      .get('/x', (_req, res) => { res.send('ok'); });
    expect((await request(app).get('/x')).status).toBe(200);
    expect(log.error).toHaveBeenCalledOnce();
  });
});
