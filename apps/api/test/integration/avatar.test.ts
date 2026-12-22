import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UPLOAD_ROOT } from '../../src/lib/uploads.js';
import { assertTestDatabase, cleanupFixtures, Client, createCustomer, createOwner, type Fixture } from '../helpers.js';

const fileOf = (url: string) => path.join(UPLOAD_ROOT, url.replace(/^\/uploads\//, ''));
const png = (w: number, h: number, color = { r: 200, g: 120, b: 40 }) =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();

let tenant: Fixture;
let other: Fixture;
let owner: Fixture;

beforeAll(async () => {
  await assertTestDatabase();
  tenant = await createCustomer({ label: 'avatar' });
  other = await createCustomer({ label: 'avatar-lain' });
  owner = await createOwner();
});
afterAll(cleanupFixtures);

async function loggedIn(fx: Fixture) {
  const c = new Client();
  await c.login(fx.email);
  return c;
}

describe('foto profil penyewa', () => {
  it('penyewa mengunggah foto: disimpan persegi 400 px WebP dan muncul di profil serta /auth/me', async () => {
    const c = await loggedIn(tenant);
    const res = await c.upload('/account/avatar', [{ name: 'saya.png', data: await png(900, 600), type: 'image/png' }], 'avatar');
    expect(res.status).toBe(200);
    const url: string = res.body.account.avatarUrl;
    expect(url).toMatch(new RegExp(`^/uploads/avatars/customer/${tenant.id}/[0-9a-f-]{36}\\.webp$`));
    // Dibaca sebagai buffer: sharp(path) menahan file terbuka di Windows (cache) sehingga tidak bisa dihapus.
    const meta = await sharp(readFileSync(fileOf(url))).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 400, 400]);
    expect((await c.get('/auth/me')).body.account.avatarUrl).toBe(url);
    expect((await c.get('/account/profile')).body.account.avatarUrl).toBe(url);
  });

  it('mengganti foto menghapus file lama', async () => {
    const c = await loggedIn(tenant);
    const first = (await c.get('/account/profile')).body.account.avatarUrl as string;
    const res = await c.upload('/account/avatar', [{ name: 'baru.png', data: await png(500, 500, { r: 30, g: 90, b: 60 }), type: 'image/png' }], 'avatar');
    expect(res.status).toBe(200);
    expect(res.body.account.avatarUrl).not.toBe(first);
    expect(existsSync(fileOf(first))).toBe(false);
    expect(existsSync(fileOf(res.body.account.avatarUrl))).toBe(true);
  });

  it('menghapus foto kembali ke avatar bawaan; hapus ulang tetap aman', async () => {
    const c = await loggedIn(tenant);
    const current = (await c.get('/account/profile')).body.account.avatarUrl as string;
    const res = await c.delete('/account/avatar');
    expect(res.status).toBe(200);
    expect(res.body.account.avatarUrl).toBeNull();
    expect(existsSync(fileOf(current))).toBe(false);
    expect((await c.delete('/account/avatar')).status).toBe(200);
  });

  it('menolak file bukan gambar, gambar terlalu kecil, dan file di atas 2 MB', async () => {
    const c = await loggedIn(tenant);
    const text = await c.upload('/account/avatar', [{ name: 'a.txt', data: Buffer.from('bukan gambar'), type: 'text/plain' }], 'avatar');
    expect([text.status, text.body.error.code]).toEqual([400, 'UPLOAD_INVALID']);
    const fake = await c.upload('/account/avatar', [{ name: 'a.png', data: Buffer.from('bukan gambar'), type: 'image/png' }], 'avatar');
    expect(fake.status).toBe(400);
    const tiny = await c.upload('/account/avatar', [{ name: 'kecil.png', data: await png(60, 60), type: 'image/png' }], 'avatar');
    expect(tiny.status).toBe(400);
    const big = Buffer.alloc(2 * 1024 * 1024 + 10, 1);
    const huge = await c.upload('/account/avatar', [{ name: 'besar.png', data: big, type: 'image/png' }], 'avatar');
    expect([huge.status, huge.body.error.code]).toEqual([413, 'UPLOAD_INVALID']);
    expect(huge.body.error.message).toMatch(/2 MB/);
    expect((await c.get('/account/profile')).body.account.avatarUrl).toBeNull();
  });

  it('setiap penyewa hanya mengubah fotonya sendiri', async () => {
    const a = await loggedIn(tenant);
    const b = await loggedIn(other);
    const up = await a.upload('/account/avatar', [{ name: 'a.png', data: await png(400, 400), type: 'image/png' }], 'avatar');
    expect(up.status).toBe(200);
    expect((await b.delete('/account/avatar')).status).toBe(200);
    expect((await a.get('/account/profile')).body.account.avatarUrl).toBe(up.body.account.avatarUrl);
    expect((await b.get('/account/profile')).body.account.avatarUrl).toBeNull();
  });

  it('pemilik kos dan tamu tidak bisa memakai fitur ini', async () => {
    const o = await loggedIn(owner);
    const res = await o.upload('/account/avatar', [{ name: 'a.png', data: await png(400, 400), type: 'image/png' }], 'avatar');
    expect([res.status, res.body.error.code]).toEqual([403, 'FORBIDDEN']);
    expect((await new Client().delete('/account/avatar')).status).toBe(401);
  });
});
