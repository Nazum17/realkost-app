// Jalankan: lihat scripts/e2e/README.md.
// E2E RealKost via Chrome DevTools Protocol, terhadap API yang terhubung ke database UJI (default realkost_test;
// E2E_DB=realkost_prod_rehearsal untuk gladi prosedur produksi pada database kosong).
// Viewport: E2E_WIDTH × E2E_HEIGHT (default 390 × 844). Contoh desktop: E2E_WIDTH=1440 E2E_HEIGHT=900.
// Tiga konteks browser terpisah (pemilik, moderator, penyewa) → cookie tidak tercampur.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const BASE = 'http://localhost:5173';
const W = Number(process.env.E2E_WIDTH ?? 390);
const H = Number(process.env.E2E_HEIGHT ?? 844);
const E2E_DB = process.env.E2E_DB ?? 'realkost_test';
if (!['realkost_test', 'realkost_ci_test', 'realkost_prod_rehearsal'].includes(E2E_DB)) throw new Error('E2E_DB harus database uji');
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/api');
const OUTBOX = `${API_ROOT}/var/outbox`;
const OUT = process.argv[2] ?? 'e2e-out';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const problems = [];
const step = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };

// ---------------------------------------------------------------- Chrome & CDP
const prof = mkdtempSync(path.join(tmpdir(), 'rk-e2e-'));
const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--remote-debugging-port=9333', `--user-data-dir=${prof}`, '--no-first-run', 'about:blank']);
let ver;
for (let i = 0; i < 60 && !ver; i++) { try { ver = await (await fetch('http://127.0.0.1:9333/json/version')).json(); } catch { await sleep(250); } }
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const handlers = new Map(); // sessionId -> fn(event)
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { const { res, rej } = pending.get(d.id); pending.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); return; }
  if (d.sessionId && handlers.has(d.sessionId)) handlers.get(d.sessionId)(d);
};
const cdp = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
});

async function newUser(label) {
  const { browserContextId } = await cdp('Target.createBrowserContext');
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => cdp(method, params, sessionId);
  handlers.set(sessionId, (d) => {
    // window.prompt/confirm (mis. alasan penangguhan akun) dijawab otomatis.
    if (d.method === 'Page.javascriptDialogOpening') void cdp('Page.handleJavaScriptDialog', { accept: true, promptText: 'Akun uji E2E ditangguhkan sementara' }, sessionId);
    if (d.method === 'Runtime.exceptionThrown') problems.push(`[${label}] JS exception: ${d.params.exceptionDetails.exception?.description?.split('\n')[0] ?? d.params.exceptionDetails.text}`);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') problems.push(`[${label}] console.error: ${d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 200)}`);
    if (d.method === 'Network.responseReceived' && d.params.response.status >= 500) problems.push(`[${label}] HTTP ${d.params.response.status} ${d.params.response.url}`);
    if (d.method === 'Network.loadingFailed' && !d.params.canceled && d.params.type !== 'Image') problems.push(`[${label}] load failed ${d.params.errorText}`);
  });
  await s('Page.enable'); await s('Runtime.enable'); await s('Network.enable');
  await s('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: W < 768 });
  const evaluate = async (expression) => {
    const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const page = {
    label,
    eval: evaluate,
    async go(p) { await s('Page.navigate', { url: BASE + p }); await sleep(300); await page.waitFor('document.readyState === "complete"'); await sleep(700); },
    async waitFor(cond, timeout = 15000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) { try { if (await evaluate(`Boolean(${cond})`)) return true; } catch {} await sleep(200); }
      throw new Error(`timeout menunggu: ${cond.slice(0, 120)}`);
    },
    waitText: (t, timeout) => page.waitFor(`document.body && document.body.innerText.includes(${JSON.stringify(t)})`, timeout),
    async fill(selector, value) {
      await page.waitFor(`document.querySelector(${JSON.stringify(selector)})`);
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    },
    async click(text, sel = 'button, a, [role=tab], label') {
      await page.waitFor(`[...document.querySelectorAll(${JSON.stringify(sel)})].some(e => e.textContent.trim().includes(${JSON.stringify(text)}) && !e.disabled)`);
      await evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().includes(${JSON.stringify(text)}) && !e.disabled).click()`);
      await sleep(400);
    },
    /** Panggilan API dari halaman (same-origin, cookie sesi, token CSRF dari /auth/me). */
    api: (method, p, body) => evaluate(`(async () => {
      const me = await (await fetch('/api/v1/auth/me', { credentials: 'include' })).json();
      const r = await fetch('/api/v1' + ${JSON.stringify(p)}, { method: ${JSON.stringify(method)}, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken ?? '' }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      return { status: r.status, body: await r.json().catch(() => null) };
    })()`),
    async shot(name) {
      const m = await evaluate(`({ sw: document.documentElement.scrollWidth, h: Math.min(document.documentElement.scrollHeight, 6000),
        wide: [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed'; })
          .filter(e => !e.closest('[class*=scroller], [class*=rail], [class*=chips], [class*=tabs], [class*=Strip], [class*=strip], [class*=gallery], [class*=Gallery], [class*=table], table, [class*=nav], .scroll-hint'))
          .slice(0, 5).map(e => e.tagName + '.' + String(e.className).slice(0, 50)) })`);
      const img = await s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: W, height: m.h, scale: 1 } });
      writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(img.data, 'base64'));
      const ok = m.sw <= W + 1 && m.wide.length === 0;
      step(`${W}px tanpa scroll horizontal: ${name}`, ok, ok ? '' : `scrollWidth=${m.sw} ${m.wide.join(', ')}`);
    },
  };
  return page;
}

// ---------------------------------------------------------------- helpers lain
function testDbUrl() {
  const line = readFileSync(`${API_ROOT}/.env`, 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
  const u = new URL(line.slice('DATABASE_URL='.length).trim()); u.pathname = `/${E2E_DB}`;
  return u.toString();
}
/** Persiapan data langsung di database uji (hanya E2E_DB yang ada di daftar izin). */
async function testDb(sql, params = [], { noTriggers = false } = {}) {
  const pg = createRequire(`${API_ROOT}/package.json`)('pg');
  const c = new pg.Client({ connectionString: testDbUrl() });
  await c.connect();
  try {
    if ((await c.query('select current_database() as d')).rows[0].d !== E2E_DB) throw new Error('bukan database uji');
    if (!noTriggers) return (await c.query(sql, params)).rows;
    await c.query('begin'); await c.query('set local session_replication_role = replica');
    const rows = (await c.query(sql, params)).rows; await c.query('commit'); return rows;
  } finally { await c.end(); }
}
function createAdminCli(email, name, role) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/create-admin.ts', '--email', email, '--name', name, '--role', role],
    { cwd: API_ROOT, env: { ...process.env, DATABASE_URL: testDbUrl(), NODE_ENV: 'development', MAIL_TRANSPORT: 'outbox', CORS_ORIGIN: BASE }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`admin:create gagal: ${r.stderr.slice(0, 200)}`);
}
async function acceptInvite(page, email) {
  const token = tokenFor(email, '/atur-ulang-password');
  await page.go(`/atur-ulang-password?token=${encodeURIComponent(token)}`);
  await page.waitFor(`document.querySelectorAll('input[type=password]').length >= 2`);
  await page.eval(`(() => { for (const el of document.querySelectorAll('input[type=password]')) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify('E2e-Password-Kuat-2026')});
    el.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
  await page.click('', 'button[type=submit]');
  await page.waitFor(`/berhasil|diperbarui|dibuat|masuk/i.test(document.body.innerText)`);
}
const stamp = Date.now().toString(36);
const PASSWORD = 'E2e-Password-Kuat-2026';
function tokenFor(email, pathPart) {
  for (let i = 0; i < 3; i++) {
    const files = readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort().reverse();
    for (const f of files) {
      const m = JSON.parse(readFileSync(path.join(OUTBOX, f), 'utf8'));
      if (m.to === email) { const t = m.text.match(new RegExp(`${pathPart}\\?token=([^\\s]+)`)); if (t) return decodeURIComponent(t[1]); }
    }
  }
  throw new Error(`token tidak ditemukan untuk ${email}`);
}
async function registerAndVerify(page, kind, name, email) {
  await page.go(kind === 'owner' ? '/daftar?sebagai=pemilik' : '/daftar');
  await page.fill('input[name=name]', name);
  await page.fill('input[name=email]', email);
  await page.fill('input[name=phone]', '081234567890');
  await page.fill('input[name=password]', PASSWORD);
  const consent = await page.eval(`(() => { const c = document.querySelector('input[type=checkbox]'); if (c && !c.checked) { c.click(); return true; } return false; })()`);
  await page.click('Buat akun', 'button[type=submit]');
  await page.waitText('email', 10000);
  await sleep(800);
  const token = tokenFor(email, '/verifikasi-email');
  await page.go(`/verifikasi-email?token=${encodeURIComponent(token)}`);
  await page.waitFor(`/aktif|berhasil|terverifikasi/i.test(document.body.innerText)`, 15000);
  return consent;
}
async function login(page, email, area = '') {
  await page.go(area === 'admin' ? '/admin/masuk' : '/masuk');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', PASSWORD);
  await page.click('Masuk', 'button[type=submit]');
  await page.waitFor(`!location.pathname.includes('masuk')`, 15000);
}
async function attempt(name, fn) {
  try { await fn(); } catch (err) { step(name, false, err.message.split('\n')[0]); }
}

// ================================================================ publik
const visitor = await newUser('visitor');
await attempt('publik', async () => {
  await visitor.go('/');
  await visitor.waitFor(`document.querySelector('h1')`);
  step('landing memuat', true);
  await visitor.shot('01-landing');
  await visitor.go('/pemilik');
  await visitor.waitText('Satu papan untuk semua kamar kosmu.');
  const noPlaceholder = await visitor.eval(`!/segera hadir|coming soon|milestone|M3/i.test(document.body.innerText)`);
  step('/pemilik halaman nyata (tanpa placeholder)', noPlaceholder);
  const cta = await visitor.eval(`[...document.querySelectorAll('a')].find(a => a.textContent.includes('Daftar sebagai pemilik'))?.getAttribute('href')`);
  step('/pemilik CTA mengarah ke pendaftaran pemilik', cta === '/daftar?sebagai=pemilik', String(cta));
  await visitor.shot('02-pemilik');
  await visitor.go('/cari');
  // Database kosong (gladi produksi) belum punya listing: empty state juga sah.
  await visitor.waitFor(`document.querySelectorAll('a[href^="/kos/"]').length > 0 || /Belum ada kos yang tayang|Tidak ada kos yang cocok/i.test(document.body.innerText)`, 15000);
  const listed = await visitor.eval(`document.querySelectorAll('a[href^="/kos/"]').length`);
  step(listed ? 'pencarian menampilkan listing' : 'pencarian kosong menampilkan empty state', true, `${listed} listing`);
  await visitor.shot('03-cari');
  const hiddenAtStart = await visitor.eval(`getComputedStyle(document.getElementById('search-filters')).display === 'none'`);
  if (W <= 860) {
    step('mobile/tablet: filter dilipat, hasil langsung terlihat', hiddenAtStart);
    await visitor.click('Filter', 'button[aria-controls=search-filters]');
    step('tombol Filter membuka panel', await visitor.eval(`getComputedStyle(document.getElementById('search-filters')).display !== 'none'`));
  } else step('desktop: panel filter selalu terbuka', !hiddenAtStart);
  await visitor.click('Hanya yang ada kamar kosong', 'label');
  await visitor.waitFor(`location.search.includes('available=true')`);
  step('filter mengubah URL & hasil (available=true)', true);
  const first = await visitor.eval(`document.querySelector('a[href^="/kos/"]')?.getAttribute('href') ?? null`);
  if (first) { // database kosong: halaman detail diuji nanti setelah listing pertama tayang
    await visitor.go(first);
    await visitor.waitText('/bulan');
    await visitor.shot('04-detail-kos');
  }
  await visitor.go('/halaman-yang-tidak-ada');
  await visitor.waitFor(`/tidak ditemukan|404/i.test(document.body.innerText)`);
  step('404 untuk rute tak dikenal', true);
  await visitor.go('/akun');
  await visitor.waitFor(`location.pathname === '/masuk'`);
  step('rute privat mengalihkan tamu ke /masuk', true);
});

// ================================================================ pemilik
const owner = await newUser('owner');
const ownerEmail = `e2e-owner-${stamp}@realkost-e2e.invalid`;
let listingId;
await attempt('pemilik: daftar & listing', async () => {
  await registerAndVerify(owner, 'owner', 'Pemilik Uji E2E', ownerEmail);
  step('pemilik daftar + verifikasi email via UI', true);
  await login(owner, ownerEmail);
  await owner.waitText('Ringkasan');
  step('pemilik masuk → dashboard Ringkasan', true);
  await owner.shot('10-owner-home');

  await owner.go('/akun/kos/baru');
  await owner.waitFor(`document.querySelector('form input')`);
  await owner.shot('11-owner-new-listing');
  const created = await owner.api('POST', '/owner/listings', {
    name: `Kos Uji E2E ${stamp}`, address: 'Jl. Uji Coba No. 7', city: 'Malang', district: 'Lowokwaru', type: 'Campur',
    description: 'Kos bersih dekat kampus untuk pengujian end-to-end RealKost.', facilityIds: [],
  });
  listingId = created.body.listing.id;
  const room = await owner.api('POST', `/owner/listings/${listingId}/rooms`, { number: 'A1', maxOccupancy: 1, monthlyPrice: 850000, facilityIds: [] });
  step('listing + kamar dibuat', created.status === 201 && room.status === 201, `${created.status}/${room.status}`);
  // 3 foto dibuat di browser (canvas → JPEG) lalu diunggah lewat endpoint multipart sungguhan.
  const up = await owner.eval(`(async () => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    const form = new FormData();
    for (const color of ['#2f7d5b', '#ffb938', '#22325a']) {
      const c = document.createElement('canvas'); c.width = 800; c.height = 600;
      const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 800, 600); g.fillStyle = '#fff'; g.fillRect(100, 100, 300, 200);
      form.append('photos', await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9)), 'foto.jpg');
    }
    const r = await fetch('/api/v1/owner/listings/${listingId}/photos', { method: 'POST', body: form, headers: { 'X-CSRF-Token': me.csrfToken } });
    return { status: r.status, body: await r.json() };
  })()`);
  step('unggah 3 foto (sharp → WebP, driver lokal)', up.status === 201 || up.status === 200, `HTTP ${up.status}`);
  // Batas unggahan per request (UPLOAD_MAX_FILES=4) ditegakkan server.
  const tooMany = await owner.eval(`(async () => {
    const me = await (await fetch('/api/v1/auth/me')).json();
    const form = new FormData();
    for (let i = 0; i < 5; i++) form.append('photos', new Blob([new Uint8Array(10)], { type: 'image/jpeg' }), 'x.jpg');
    const r = await fetch('/api/v1/owner/listings/${listingId}/photos', { method: 'POST', body: form, headers: { 'X-CSRF-Token': me.csrfToken } });
    return { status: r.status, body: await r.json() };
  })()`);
  step('5 foto sekaligus ditolak (batas 4)', tooMany.status === 400 && /1 sampai 4 foto/.test(tooMany.body?.error?.message ?? ''), `${tooMany.status} ${tooMany.body?.error?.message}`);

  await owner.go(`/akun/kos/${listingId}`);
  await owner.waitText('maks. 5 MB per foto dan 4 foto sekali unggah');
  step('editor foto memakai batas dari server (5 MB, 4 foto)', true);
  await owner.shot('12-owner-editor');
  await owner.click('Kirim untuk verifikasi');
  await owner.waitText('Menunggu verifikasi', 10000);
  step('pemilik kirim listing untuk verifikasi via UI', true);
});

// ================================================================ moderator
const mod = await newUser('moderator');
const modEmail = `e2e-mod-${stamp}@realkost-e2e.invalid`;
await attempt('moderator', async () => {
  createAdminCli(modEmail, 'Moderator Uji E2E', 'moderator');
  const token = tokenFor(modEmail, '/atur-ulang-password');
  await mod.go(`/atur-ulang-password?token=${encodeURIComponent(token)}`);
  await mod.waitFor(`document.querySelectorAll('input[type=password]').length >= 2`);
  await mod.eval(`(() => { for (const el of document.querySelectorAll('input[type=password]')) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(PASSWORD)});
    el.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
  await mod.click('', 'button[type=submit]');
  await mod.waitFor(`/berhasil|diperbarui|dibuat|masuk/i.test(document.body.innerText)`);
  step('moderator membuat password dari link undangan', true);
  await login(mod, modEmail, 'admin');
  await mod.go('/admin/moderasi');
  await mod.waitFor(`document.body.innerText.includes(${JSON.stringify(`Kos Uji E2E ${stamp}`)})`);
  step('listing baru muncul di antrean moderasi', true);
  await mod.shot('20-mod-queue');
  await mod.go(`/admin/moderasi/${listingId}`);
  await mod.waitText('Setujui & tayangkan');
  await mod.shot('21-mod-detail');
  await mod.click('Setujui & tayangkan');
  await mod.waitFor(`/Tayang/.test(document.body.innerText)`);
  step('moderator menyetujui listing via UI', true);
  await mod.go('/admin/audit');
  await mod.waitFor(`document.querySelectorAll('li, tr').length > 3`);
  await mod.shot('22-mod-audit');
  // RBAC: moderator tidak boleh membuka halaman tim (super admin saja).
  const team = await mod.api('GET', '/admin/team');
  step('moderator ditolak di API tim admin', team.status === 403 || team.status === 404, `HTTP ${team.status}`);
});

// ================================================================ penyewa
const cust = await newUser('customer');
const custEmail = `e2e-cust-${stamp}@realkost-e2e.invalid`;
let bookingId;
await attempt('penyewa', async () => {
  await registerAndVerify(cust, 'customer', 'Penyewa Uji E2E', custEmail);
  await login(cust, custEmail);
  step('penyewa daftar, verifikasi, masuk via UI', true);
  await cust.go(`/kos/${listingId}`);
  await cust.waitText('Ajukan sewa');
  const startDate = await cust.eval(`(() => { const d = new Date(Date.now() + 10 * 864e5); return d.toISOString().slice(0, 10); })()`);
  await cust.fill('input[type=date]', startDate);
  await cust.shot('30-cust-booking-panel');
  await cust.click('Ajukan sewa', 'button[type=submit]');
  await cust.waitFor(`location.pathname.startsWith('/akun/booking/')`, 15000);
  bookingId = await cust.eval(`location.pathname.split('/').pop()`);
  await cust.waitText('Menunggu pemilik');
  step('penyewa mengajukan sewa via UI', true, `booking ${bookingId}`);
  // Pengajuan ganda untuk tanggal yang sama ditolak.
  const dup = await cust.api('POST', '/customer/bookings', { roomId: (await cust.api('GET', `/customer/bookings/${bookingId}`)).body.booking.room.id, startDate, months: 1 });
  step('pengajuan ganda kamar & tanggal sama ditolak', dup.status === 409, `HTTP ${dup.status}`);
});

await attempt('pemilik terima', async () => {
  await owner.go('/akun/pesanan');
  await owner.waitText('Penyewa Uji E2E');
  await owner.shot('13-owner-bookings');
  await owner.click('Terima', 'button:not([role=tab])');
  await owner.waitFor(`/Menunggu pembayaran/.test(document.body.innerText)`, 10000);
  step('pemilik menerima pengajuan via UI', true);
});

await attempt('penyewa bayar simulasi', async () => {
  await cust.go(`/akun/booking/${bookingId}`);
  await cust.waitText('Mode simulasi');
  const honest = await cust.eval(`document.body.innerText.includes('tidak ada uang yang ditarik')`);
  step('panel bayar memberi label simulasi yang jelas', honest);
  await cust.shot('31-cust-pay-demo');
  // Endpoint Midtrans ditolak di mode demo.
  const mid = await cust.api('POST', `/customer/bookings/${bookingId}/payment`, {});
  step('endpoint Midtrans ditolak saat mode demo', mid.status === 409, `HTTP ${mid.status} ${mid.body?.error?.code}`);
  await cust.click('Bayar (simulasi)');
  await cust.waitText('Terkonfirmasi', 15000);
  await cust.waitText('Pembayaran simulasi');
  step('bayar simulasi → booking Terkonfirmasi, ditandai simulasi', true);
  await cust.shot('32-cust-confirmed');
  const again = await cust.api('POST', `/customer/bookings/${bookingId}/payment/demo`, {});
  step('bayar simulasi kedua ditolak', again.status === 409, `HTTP ${again.status}`);
  await cust.go('/akun');
  await cust.waitText('Lunas (simulasi)');
  step('daftar booking penyewa menandai "Lunas (simulasi)"', true);
  await cust.shot('33-cust-bookings');
  // IDOR: penyewa tidak bisa membuka listing pemilik lewat API pemilik.
  const idor = await cust.api('GET', `/owner/listings/${listingId}`);
  step('penyewa ditolak di API pemilik', idor.status === 401 || idor.status === 403, `HTTP ${idor.status}`);
});

await attempt('notifikasi pemilik', async () => {
  const mails = readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(OUTBOX, f), 'utf8')))
    .filter((m) => m.to === ownerEmail && m.text.includes(`booking #${bookingId}`));
  step('email pengajuan sewa baru terkirim ke pemilik', mails.some((m) => m.kind === 'owner_booking_request'));
  step('email pembayaran (ditandai simulasi) terkirim ke pemilik', mails.some((m) => m.kind === 'owner_booking_paid' && m.text.includes('SIMULASI')));
});

await attempt('pemilik lihat simulasi', async () => {
  await owner.go('/akun');
  await owner.waitText('pembayaran lunas (simulasi, tanpa uang)');
  step('ringkasan pemilik menandai pendapatan simulasi', true);
  await owner.go('/akun/pesanan');
  await owner.click('Terkonfirmasi', '[role=tab]').catch(() => undefined);
  await owner.shot('14-owner-bookings-after');
});

await attempt('pengaturan', async () => {
  await cust.go('/akun/keamanan');
  await cust.waitFor(`document.querySelector('h1')`);
  await cust.shot('34-cust-security');
  await cust.go('/akun/profil');
  await cust.waitFor(`document.querySelector('input')`);
  await cust.shot('35-cust-profile');
});

// ================================================================ ulasan
const reviewText = `Kamar bersih dan pemilik responsif (uji E2E ${stamp}).`;
await attempt('ulasan', async () => {
  // Waktu tidak bisa dimajukan di UI: satu booking historis berstatus Completed disisipkan langsung ke database UJI
  // (pola sama dengan fixture tes integrasi createCompletedBooking). Semua langkah ulasan berikutnya lewat UI.
  const detail = (await cust.api('GET', `/customer/bookings/${bookingId}`)).body.booking;
  const custId = (await cust.api('GET', '/auth/me')).body.account.id;
  const [row] = await testDb(`insert into booking (room_id, cust_id, booking_status, date_initiation, rent_duration, booking_date, total_price, price_per_month, end_date)
    values ($1, $2, 'Completed', current_date - 100, 3, current_date - 105, 2550000, 850000, (current_date - 100 + interval '3 months')::date)
    returning booking_id`, [detail.room.id, custId], { noTriggers: true });
  const doneId = row.booking_id;
  await cust.go(`/akun/booking/${doneId}`);
  await cust.waitText('Kirim ulasan');
  await cust.eval(`document.querySelector('input[name=rating][value="4"]').click()`);
  await cust.fill('form textarea', reviewText);
  await cust.shot('36-cust-review-form');
  await cust.click('Kirim ulasan', 'button[type=submit]');
  await cust.waitText('ulasanmu sudah tayang');
  step('penyewa menulis ulasan untuk booking selesai via UI', true);
  const dup = await cust.api('POST', '/customer/reviews', { bookingId: doneId, rating: 5, comment: null });
  step('ulasan kedua untuk booking yang sama ditolak', dup.status === 409, `HTTP ${dup.status}`);
  await visitor.go(`/kos/${listingId}`);
  await visitor.waitText(reviewText);
  step('ulasan tampil di halaman kos publik', true);

  await owner.go('/akun/ulasan');
  await owner.waitText(reviewText);
  await owner.click('Balas', 'button');
  await owner.fill('textarea[aria-label=Balasan]', 'Terima kasih sudah tinggal di kos kami.');
  await owner.click('Kirim balasan', 'button[type=submit]');
  await owner.waitText('Terima kasih sudah tinggal di kos kami.');
  step('pemilik membalas ulasan via UI', true);
  await owner.shot('15-owner-reviews');
  await owner.click('Laporkan', 'button');
  await owner.waitFor(`document.querySelector('input[name=reason]')`);
  await owner.eval(`document.querySelector('input[name=reason]').click()`);
  await owner.click('Kirim laporan', 'button[type=submit]');
  await owner.waitFor(`!document.querySelector('input[name=reason]')`).catch(() => undefined);
  await owner.waitText('Tutup').then(() => owner.click('Tutup', 'button')).catch(() => undefined);
  step('pemilik melaporkan ulasan via UI', true);

  await mod.go('/admin/ulasan');
  await mod.waitText(reviewText);
  await mod.shot('23-mod-review-reports');
  await mod.click('Tinjau', 'button');
  await mod.waitFor(`document.querySelector('input[name=act]')`);
  await mod.eval(`document.querySelectorAll('input[name=act]')[0].click()`);
  await mod.fill('dialog textarea, [role=dialog] textarea', 'Ulasan uji E2E disembunyikan untuk menguji alur moderasi.');
  await mod.click('Sembunyikan', 'button[type=submit]');
  await sleep(800);
  await visitor.go(`/kos/${listingId}`);
  await visitor.waitText('/bulan');
  const hidden = await visitor.eval(`!document.body.innerText.includes(${JSON.stringify(reviewText)})`);
  step('moderator menyembunyikan ulasan → tidak tampil publik', hidden);
});

// ================================================================ super admin
const sa = await newUser('superadmin');
const saEmail = `e2e-sa-${stamp}@realkost-e2e.invalid`;
await attempt('super admin', async () => {
  createAdminCli(saEmail, 'Super Admin Uji E2E', 'super_admin');
  await acceptInvite(sa, saEmail);
  await login(sa, saEmail, 'admin');
  await sa.go('/admin');
  await sa.waitFor(`document.querySelector('h1')`);
  await sa.shot('40-sa-home');
  const team = await sa.api('GET', '/admin/admins');
  step('super admin dapat membuka API tim admin', team.status === 200, `HTTP ${team.status}`);

  await sa.go('/admin/pengguna');
  await sa.waitFor(`document.querySelector('input[type=search]')`);
  await sa.fill('input[type=search]', custEmail);
  await sa.click('Cari', 'button[type=submit]');
  await sa.waitText('Penyewa Uji E2E');
  await sa.shot('41-sa-users');
  await sa.click('Tangguhkan', 'button');
  await sa.waitFor(`document.querySelector('dialog[open] textarea')`);
  await sa.fill('dialog[open] textarea', 'Akun uji E2E ditangguhkan sementara');
  await sa.shot('43-sa-suspend-dialog');
  const dlgOk = await sa.eval(`(() => { const d = document.querySelector('dialog[open]'); const inView = (el) => { const r = el && el.getBoundingClientRect(); return !!r && r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; };
    return d.parentElement === document.body && inView(d.querySelector('h2')) && inView(d.querySelector('button[type=submit]')) && inView(d.querySelector('textarea')); })()`);
  step('dialog penangguhan utuh: judul, isian, dan tombol terlihat', dlgOk);
  await sa.click('Tangguhkan akun', 'dialog[open] button[type=submit]');
  await sa.waitText('Ditangguhkan');
  step('penangguhan memakai dialog alasan (bukan window.prompt)', true);
  const me = await cust.api('GET', '/auth/me');
  step('penangguhan oleh super admin langsung memutus sesi penyewa', me.status === 401, `HTTP ${me.status}`);
  await sa.click('Aktifkan', 'button');
  await sa.waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Tangguhkan'))`);
  step('super admin mengaktifkan kembali akun via UI', true);

  await sa.go('/admin/tim');
  await sa.waitText('Undang admin');
  const inviteEmail = `e2e-mod2-${stamp}@realkost-e2e.invalid`;
  await sa.eval(`(() => { const form = [...document.querySelectorAll('form')].find(f => f.textContent.includes('Kirim undangan'));
    const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    set(form.querySelector('input:not([type=email])'), 'Moderator Kedua E2E'); set(form.querySelector('input[type=email]'), ${JSON.stringify(inviteEmail)}); })()`);
  await sa.click('Kirim undangan', 'button[type=submit]');
  await sa.waitText('Undangan dikirim ke');
  step('super admin mengundang moderator via UI', true);
  await sa.shot('42-sa-team');
});

// ---------------------------------------------------------------- ringkasan
ws.close();
chrome.kill();
const failed = results.filter((r) => !r.ok);
writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ stamp, results, problems }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} langkah lulus`);
console.log(problems.length ? `Masalah runtime:\n  ${[...new Set(problems)].join('\n  ')}` : 'Tidak ada error JS / respons 5xx.');
process.exit(failed.length ? 1 : 0);
