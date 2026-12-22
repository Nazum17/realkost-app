/**
 * Cloudflare Pages Function: meneruskan /api/* ke API RealKost (Vercel) agar browser hanya melihat SATU origin
 * (<proyek>.pages.dev). Akibatnya cookie sesi tetap first-party (__Host-, SameSite=Lax) dan pemeriksaan
 * Origin/CSRF di API tetap berlaku tanpa CORS lintas domain.
 *
 * Variabel (Cloudflare Pages → Settings → Variables and Secrets):
 *   API_ORIGIN    https://<proyek>.vercel.app   (tanpa garis miring di akhir)
 *   PROXY_SECRET  sama dengan PROXY_SECRET di API (secret, min. 32 karakter)
 *
 * Keamanan:
 *  - IP klien diambil dari CF-Connecting-IP (diisi Cloudflare, tidak bisa diatur browser) dan dikirim di
 *    X-RealKost-Client-IP. Vercel menimpa X-Forwarded-For dengan IP server Cloudflare, jadi API memakai header ini —
 *    dan hanya setelah X-Proxy-Secret cocok. Nilai X-RealKost-Client-IP / X-Forwarded-For kiriman browser dibuang.
 *  - Header X-Proxy-Secret dari browser dibuang lalu diisi dari secret server.
 *  - Redirect tidak diikuti (diteruskan apa adanya); hanya path /api/* yang diproxy (_routes.json).
 */
const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host'];
const DROP_FROM_CLIENT = ['x-proxy-secret', 'x-realkost-client-ip', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded'];

function unavailable(message) {
  return new Response(JSON.stringify({ error: { code: 'UPSTREAM_UNAVAILABLE', message } }), {
    status: 503,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-RealKost-Upstream': 'unavailable', 'Retry-After': '5' },
  });
}

export async function onRequest({ request, env }) {
  const origin = env.API_ORIGIN;
  if (!origin || !/^https:\/\/[^/]+$/.test(origin)) return unavailable('API belum dikonfigurasi pada hosting frontend.');

  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, origin);

  const headers = new Headers(request.headers);
  for (const h of [...HOP_BY_HOP, ...DROP_FROM_CLIENT]) headers.delete(h);
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp) {
    headers.set('X-RealKost-Client-IP', clientIp);
    headers.set('X-Forwarded-For', clientIp);
  }
  headers.set('X-Forwarded-Proto', 'https');
  if (env.PROXY_SECRET) headers.set('X-Proxy-Secret', env.PROXY_SECRET);

  const hasBody = !['GET', 'HEAD'].includes(request.method);
  let upstream;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });
  } catch {
    return unavailable('Server sedang dinyalakan. Coba lagi sebentar.');
  }

  const out = new Headers(upstream.headers);
  // Halaman error HTML dari platform hosting saat proses API belum siap → tandai agar frontend mencoba ulang.
  if ([502, 503, 504].includes(upstream.status) && !(out.get('content-type') ?? '').includes('application/json')) {
    return unavailable('Server sedang dinyalakan. Coba lagi sebentar.');
  }
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}
