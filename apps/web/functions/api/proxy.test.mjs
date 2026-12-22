// Uji Pages Function proxy tanpa Cloudflare: `npm run test:functions -w apps/web` (node:test bawaan Node ≥ 20).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { onRequest } from './[[path]].js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const env = { API_ORIGIN: 'https://realkost-api.vercel.app', PROXY_SECRET: 's'.repeat(40) };

test('meneruskan path+query, menimpa X-Forwarded-For, membuang rahasia palsu dari browser', async () => {
  let seen;
  globalThis.fetch = async (url, init) => { seen = { url: String(url), init }; return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': '__Host-rk_session=x; Path=/; Secure; HttpOnly' } }); };
  const request = new Request('https://realkost.pages.dev/api/v1/listings?city=Malang', {
    headers: { 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.2.3.4', 'x-realkost-client-ip': '1.2.3.4', 'x-proxy-secret': 'tebakan', cookie: 'rk=1', origin: 'https://realkost.pages.dev' },
  });
  const res = await onRequest({ request, env });
  assert.equal(seen.url, 'https://realkost-api.vercel.app/api/v1/listings?city=Malang');
  assert.equal(seen.init.headers.get('x-forwarded-for'), '203.0.113.7');
  assert.equal(seen.init.headers.get('x-realkost-client-ip'), '203.0.113.7');
  assert.equal(seen.init.headers.get('x-proxy-secret'), env.PROXY_SECRET);
  assert.equal(seen.init.headers.get('cookie'), 'rk=1');
  assert.equal(seen.init.headers.get('origin'), 'https://realkost.pages.dev');
  assert.equal(seen.init.redirect, 'manual');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /__Host-rk_session/);
});

test('API tidak terjangkau / halaman error HTML platform → 503 bertanda agar frontend mencoba ulang', async () => {
  globalThis.fetch = async () => { throw new TypeError('connect failed'); };
  const r1 = await onRequest({ request: new Request('https://x.pages.dev/api/v1/health'), env });
  assert.equal(r1.status, 503);
  assert.equal(r1.headers.get('x-realkost-upstream'), 'unavailable');

  globalThis.fetch = async () => new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
  const r2 = await onRequest({ request: new Request('https://x.pages.dev/api/v1/health'), env });
  assert.equal(r2.headers.get('x-realkost-upstream'), 'unavailable');
});

test('503 JSON milik aplikasi diteruskan apa adanya (tidak dicoba ulang)', async () => {
  globalThis.fetch = async () => new Response('{"error":{"code":"PAYMENT_NOT_CONFIGURED"}}', { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } });
  const r = await onRequest({ request: new Request('https://x.pages.dev/api/v1/customer/bookings/1/payment', { method: 'POST', body: '{}' }), env });
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('x-realkost-upstream'), null);
});

test('API_ORIGIN kosong atau bukan https ditolak', async () => {
  for (const bad of [undefined, 'http://api.example', 'https://api.example/path']) {
    const r = await onRequest({ request: new Request('https://x.pages.dev/api/v1/health'), env: { API_ORIGIN: bad } });
    assert.equal(r.status, 503);
  }
});

test('tanpa CF-Connecting-IP, IP kiriman browser tetap dibuang (tidak diteruskan)', async () => {
  let seen;
  globalThis.fetch = async (url, init) => { seen = init; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  await onRequest({ request: new Request('https://x.pages.dev/api/v1/health', { headers: { 'x-realkost-client-ip': '6.6.6.6', 'x-forwarded-for': '6.6.6.6' } }), env });
  assert.equal(seen.headers.get('x-realkost-client-ip'), null);
  assert.equal(seen.headers.get('x-forwarded-for'), null);
});
