/**
 * Keamanan sesi: cookie, penyimpanan token, logout, kedaluwarsa idle/absolut, rotasi,
 * CSRF/Origin, dan pengelolaan sesi sendiri (termasuk IDOR pada sesi orang lain).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import request from 'supertest';
import { db } from '../../src/db/database.js';
import { sha256 } from '../../src/lib/crypto.js';
import {
  assertTestDatabase, cleanupFixtures, Client, createAdminFixture, createCustomer, latestSessionId, makeApp, ORIGIN, PASSWORD,
} from '../helpers.js';

beforeAll(assertTestDatabase);
afterAll(cleanupFixtures);

const sessionCookie = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('rk_session='));

describe('cookie & penyimpanan sesi', () => {
  it('cookie HttpOnly + SameSite=Lax; tanpa "ingat saya" berupa cookie sesi browser', async () => {
    const cust = await createCustomer();
    const res = await new Client().signIn(cust);
    const cookie = sessionCookie(res)!;
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).not.toMatch(/Expires=/i);
    // Token tidak pernah dikirim di body (tidak bisa dibaca JavaScript).
    expect(JSON.stringify(res.body)).not.toContain(cookie.split(';')[0]!.split('=')[1]);
  });

  it('"ingat saya" memberi cookie persisten 30 hari; admin tidak pernah mendapat "ingat saya"', async () => {
    const cust = await createCustomer();
    const res = await new Client().signIn(cust, { rememberMe: true });
    const expires = /Expires=([^;]+)/i.exec(sessionCookie(res)!)?.[1];
    const days = (new Date(expires!).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThanOrEqual(30);

    const admin = await createAdminFixture('moderator');
    const resAdmin = await new Client().signIn(admin, { rememberMe: true });
    expect(sessionCookie(resAdmin)).not.toMatch(/Expires=/i);
    const row = await db.selectFrom('auth_session').select(['remember_me', 'expires_at', 'created_at'])
      .where('session_id', '=', await latestSessionId(admin)).executeTakeFirstOrThrow();
    expect(row.remember_me).toBe(false);
    expect(row.expires_at.getTime() - row.created_at.getTime()).toBeLessThanOrEqual(8 * 3_600_000 + 1000);
  });

  it('database hanya menyimpan SHA-256 token, bukan token aslinya', async () => {
    const cust = await createCustomer();
    const res = await new Client().signIn(cust);
    const token = sessionCookie(res)!.split(';')[0]!.split('=')[1]!;
    const rows = await db.selectFrom('auth_session').select(['token_hash'])
      .where('account_type', '=', 'customer').where('account_id', '=', cust.id).execute();
    expect(rows).toHaveLength(1);
    expect(Buffer.compare(rows[0]!.token_hash, sha256(token))).toBe(0);
    expect(rows[0]!.token_hash.toString('utf8')).not.toContain(token);
  });

  it('cookie palsu / tidak dikenal tidak memberi akses', async () => {
    const res = await request(makeApp()).get('/api/v1/auth/me').set('Cookie', `rk_session=${'A'.repeat(43)}`);
    expect(res.status).toBe(401);
  });
});

describe('logout', () => {
  it('logout mencabut sesi di server; cookie lama tidak bisa dipakai ulang', async () => {
    const cust = await createCustomer();
    const c = new Client();
    const login = await c.signIn(cust);
    const stolen = sessionCookie(login)!.split(';')[0]!;
    expect((await c.post('/auth/logout')).status).toBe(204);
    expect((await c.get('/auth/me')).status).toBe(401);
    // Replay cookie yang sudah logout.
    const replay = await request(makeApp()).get('/api/v1/auth/me').set('Cookie', stolen);
    expect(replay.status).toBe(401);
    const row = await db.selectFrom('auth_session').select('revoke_reason')
      .where('session_id', '=', await latestSessionId(cust)).executeTakeFirstOrThrow();
    expect(row.revoke_reason).toBe('logout');
  });

  it('logout semua perangkat', async () => {
    const cust = await createCustomer();
    const a = new Client();
    const b = new Client();
    await a.signIn(cust);
    await b.signIn(cust);
    const res = await a.post('/auth/logout-all');
    expect(res.status).toBe(200);
    expect(res.body.revokedSessions).toBe(2);
    expect((await a.get('/auth/me')).status).toBe(401);
    expect((await b.get('/auth/me')).status).toBe(401);
  });
});

describe('kedaluwarsa sesi', () => {
  it('customer: sesi lewat batas idle 7 hari ditolak', async () => {
    const cust = await createCustomer();
    const c = new Client();
    await c.signIn(cust, { rememberMe: true });
    await sql`update auth_session set created_at = now() - interval '9 days', last_seen_at = now() - interval '8 days'
              where session_id = ${await latestSessionId(cust)}`.execute(db);
    expect((await c.get('/auth/me')).status).toBe(401);
  });

  it('customer: sesi lewat batas absolut ditolak walau aktif', async () => {
    const cust = await createCustomer();
    const c = new Client();
    await c.signIn(cust);
    await sql`update auth_session set created_at = now() - interval '2 days', expires_at = now() - interval '1 second'
              where session_id = ${await latestSessionId(cust)}`.execute(db);
    expect((await c.get('/auth/me')).status).toBe(401);
  });

  it('admin: idle 30 menit → harus masuk lagi', async () => {
    const admin = await createAdminFixture('moderator');
    const c = new Client();
    await c.signIn(admin);
    expect((await c.get('/admin/stats')).status).toBe(200);
    await sql`update auth_session set created_at = now() - interval '1 hour', last_seen_at = now() - interval '31 minutes'
              where session_id = ${await latestSessionId(admin)}`.execute(db);
    expect((await c.get('/admin/stats')).status).toBe(401);
  });

  it('aktivitas memperbarui last_seen_at (idle dihitung dari aktivitas terakhir)', async () => {
    const cust = await createCustomer();
    const c = new Client();
    await c.signIn(cust);
    const id = await latestSessionId(cust);
    await sql`update auth_session set created_at = now() - interval '3 days', last_seen_at = now() - interval '2 days' where session_id = ${id}`.execute(db);
    // Ubah expires_at agar sesi tidak melewati batas absolut 1 hari dalam skenario ini.
    await sql`update auth_session set expires_at = now() + interval '1 day' where session_id = ${id}`.execute(db);
    expect((await c.get('/auth/me')).status).toBe(200);
    const row = await db.selectFrom('auth_session').select('last_seen_at').where('session_id', '=', id).executeTakeFirstOrThrow();
    expect(Date.now() - row.last_seen_at.getTime()).toBeLessThan(60_000);
  });
});

describe('rotasi sesi (anti fiksasi)', () => {
  it('login ulang di browser yang sama mencabut sesi lama dan memberi token baru', async () => {
    const cust = await createCustomer();
    const c = new Client();
    const first = await c.signIn(cust);
    const oldId = await latestSessionId(cust);
    const second = await c.signIn(cust);
    expect(sessionCookie(second)).not.toBe(sessionCookie(first));
    const old = await db.selectFrom('auth_session').select('revoke_reason').where('session_id', '=', oldId).executeTakeFirstOrThrow();
    expect(old.revoke_reason).toBe('rotated');
    expect((await c.get('/auth/me')).status).toBe(200);
  });
});

describe('CSRF & Origin', () => {
  it('request mengubah data tanpa Origin / dari origin asing ditolak, bahkan sebelum login', async () => {
    const app = makeApp();
    const noOrigin = await request(app).post('/api/v1/auth/login').send({ email: 'a@b.co', password: 'x' });
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error.code).toBe('BAD_ORIGIN');
    const evil = await request(app).post('/api/v1/auth/login').set('Origin', 'https://evil.example').send({ email: 'a@b.co', password: 'x' });
    expect(evil.status).toBe(403);
  });

  it('dengan sesi aktif, request tanpa X-CSRF-Token yang benar ditolak', async () => {
    const cust = await createCustomer();
    const c = new Client();
    await c.signIn(cust);
    const token = c.csrfToken;
    c.csrfToken = null;
    const missing = await c.patch('/account/profile', { name: 'Diubah Penyerang' });
    expect(missing.status).toBe(403);
    expect(missing.body.error.code).toBe('CSRF_INVALID');
    c.csrfToken = 'x'.repeat(43);
    expect((await c.patch('/account/profile', { name: 'Diubah Penyerang' })).status).toBe(403);
    c.csrfToken = token;
    const ok = await c.patch('/account/profile', { name: 'Nama Baru Sah' });
    expect(ok.status).toBe(200);
    expect(ok.body.account.name).toBe('Nama Baru Sah');
  });

  it('token CSRF tersedia lewat /auth/me untuk halaman yang dimuat ulang', async () => {
    const cust = await createCustomer();
    const c = new Client();
    const login = await c.signIn(cust);
    const me = await c.get('/auth/me');
    expect(me.body.csrfToken).toBe(login.body.csrfToken);
    expect(me.headers['cache-control']).toContain('no-store');
  });

  it('JSON rusak dan body terlalu besar dijawab 4xx, bukan error server', async () => {
    const app = makeApp();
    const broken = await request(app).post('/api/v1/auth/login').set('Origin', ORIGIN)
      .set('Content-Type', 'application/json').send('{"email": ');
    expect(broken.status).toBe(400);
    const big = await request(app).post('/api/v1/auth/login').set('Origin', ORIGIN)
      .send({ email: 'a@b.co', password: 'x'.repeat(200_000) });
    expect(big.status).toBe(413);
  });

  it('CORS hanya untuk origin frontend', async () => {
    const res = await request(makeApp()).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    const ok = await request(makeApp()).get('/api/v1/health').set('Origin', ORIGIN);
    expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN);
  });
});

describe('daftar & pencabutan sesi sendiri', () => {
  it('melihat sesi aktif, menandai sesi ini, mencabut perangkat lain', async () => {
    const cust = await createCustomer();
    const here = new Client();
    const other = new Client();
    await here.signIn(cust);
    await other.signIn(cust);
    const list = await here.get('/account/sessions');
    expect(list.status).toBe(200);
    expect(list.body.sessions).toHaveLength(2);
    const otherSession = list.body.sessions.find((s: { current: boolean }) => !s.current);
    expect((await here.delete(`/account/sessions/${otherSession.id}`)).status).toBe(204);
    expect((await other.get('/auth/me')).status).toBe(401);
    expect((await here.get('/auth/me')).status).toBe(200);
  });

  it('IDOR: tidak bisa mencabut sesi milik akun lain (404, sesi tetap aktif)', async () => {
    const victim = await createCustomer();
    const attacker = await createCustomer();
    const v = new Client();
    await v.signIn(victim);
    const a = new Client();
    await a.signIn(attacker);
    const victimSession = await latestSessionId(victim);
    const res = await a.delete(`/account/sessions/${victimSession}`);
    expect(res.status).toBe(404);
    expect((await v.get('/auth/me')).status).toBe(200);
    // ID bukan UUID juga 404, bukan error server.
    expect((await a.delete('/account/sessions/1%20or%201=1')).status).toBe(404);
  });

  it('password yang dikirim tidak pernah muncul di respons', async () => {
    const cust = await createCustomer();
    const res = await new Client().signIn(cust);
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
    expect(JSON.stringify(res.body)).not.toContain('$argon2id$');
  });
});
