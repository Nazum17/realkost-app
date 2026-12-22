import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { requireProxySecret } from './proxy-secret.js';

const SECRET = 'r'.repeat(40);
const app = express();
app.use(requireProxySecret(SECRET));
app.all('/{*any}', (req, res) => { res.json({ path: req.path, leaked: req.headers['x-proxy-secret'] ?? null }); });
describe('requireProxySecret', () => {
  it('menolak akses langsung tanpa / dengan rahasia salah', async () => {
    expect((await request(app).get('/api/v1/listings')).status).toBe(403);
    expect((await request(app).get('/api/v1/listings').set('X-Proxy-Secret', 'x'.repeat(40))).status).toBe(403);
    expect((await request(app).get('/api/v1/listings').set('X-Proxy-Secret', 'pendek')).status).toBe(403);
  });

  it('menerima rahasia yang benar dan tidak meneruskannya ke handler', async () => {
    const res = await request(app).get('/api/v1/listings').set('X-Proxy-Secret', SECRET);
    expect(res.status).toBe(200);
    expect(res.body.leaked).toBeNull();
  });

  it('health check & webhook bersignature tetap bisa diakses langsung', async () => {
    expect((await request(app).get('/api/v1/health')).status).toBe(200);
    expect((await request(app).post('/api/v1/payments/midtrans/notification')).status).toBe(200);
  });

  it('tanpa PROXY_SECRET middleware tidak memeriksa apa pun (dev)', async () => {
    const open = express().use(requireProxySecret(undefined)).get('/x', (_q, r) => { r.send('ok'); });
    expect((await request(open).get('/x')).status).toBe(200);
  });
});

describe('IP klien dari proxy (X-RealKost-Client-IP)', () => {
  const ipApp = (secret: string | undefined) => express()
    .use(requireProxySecret(secret))
    .all('/{*any}', (req, res) => { res.json({ ip: req.ip, header: req.headers['x-realkost-client-ip'] ?? null }); });

  it('dipercaya hanya setelah rahasia proxy cocok, lalu header dibuang', async () => {
    const res = await request(ipApp(SECRET)).get('/api/v1/listings').set('X-Proxy-Secret', SECRET).set('X-RealKost-Client-IP', '203.0.113.9');
    expect(res.body).toEqual({ ip: '203.0.113.9', header: null });
    const v6 = await request(ipApp(SECRET)).get('/api/v1/listings').set('X-Proxy-Secret', SECRET).set('X-RealKost-Client-IP', '2001:db8::7');
    expect(v6.body.ip).toBe('2001:db8::7');
  });

  it('tanpa rahasia yang benar, IP kiriman ditolak bersama request-nya', async () => {
    const res = await request(ipApp(SECRET)).get('/api/v1/listings').set('X-RealKost-Client-IP', '203.0.113.9');
    expect(res.status).toBe(403);
  });

  it('jalur yang dikecualikan dan mode dev tanpa rahasia tidak pernah memakai IP kiriman', async () => {
    const health = await request(ipApp(SECRET)).get('/api/v1/health').set('X-RealKost-Client-IP', '203.0.113.9');
    expect(health.body.ip).not.toBe('203.0.113.9');
    expect(health.body.header).toBeNull();
    const dev = await request(ipApp(undefined)).get('/x').set('X-RealKost-Client-IP', '203.0.113.9');
    expect(dev.body.ip).not.toBe('203.0.113.9');
    expect(dev.body.header).toBeNull();
  });

  it('nilai yang bukan alamat IP diabaikan (req.ip tetap dari koneksi)', async () => {
    for (const bad of ['bukan-ip', '203.0.113.9, 10.0.0.1', '999.1.1.1', '']) {
      const res = await request(ipApp(SECRET)).get('/api/v1/listings').set('X-Proxy-Secret', SECRET).set('X-RealKost-Client-IP', bad);
      expect(res.status).toBe(200);
      expect(res.body.ip).not.toBe(bad);
      expect(res.body.header).toBeNull();
    }
  });
});
