#!/usr/bin/env node
/**
 * Foto ILUSTRASI untuk data demo, diunggah lewat website seperti pemilik sungguhan, lalu disetujui moderator demo.
 * Gambar dibuat dari SVG (gedung + kamar, bertuliskan "Ilustrasi"), bukan foto orang/tempat sungguhan.
 *
 *   node scripts/demo/seed-photos.mjs http://localhost:5173
 *   node scripts/demo/seed-photos.mjs https://preview.realkost.pages.dev
 *   node scripts/demo/seed-photos.mjs https://realkost.pages.dev --production     (disetujui 14-12-2026)
 *
 * Alur per kos tayang tanpa foto: pemilik mengunggah 2 foto (1 request per foto) → trigger mengembalikan kos ke
 * antrean verifikasi → admin demo menyetujui. Kos yang sudah berfoto dilewati (aman dijalankan ulang).
 * Password akun demo dibaca dari realkost-secrets/demo.env dan tidak dicetak.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sharp = createRequire(path.join(root, 'apps/api/package.json'))('sharp');
const FRONT = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(FRONT)) { console.error('pakai: seed-photos.mjs <FRONTEND_URL> [--production]'); process.exit(1); }
if (FRONT === 'https://realkost.pages.dev' && !process.argv.includes('--production')) { console.error('Produksi butuh --production.'); process.exit(1); }
const BASE = `${FRONT}/api/v1`;
const PASSWORD = /^DEMO_PASSWORD=(.*)$/m.exec(readFileSync(path.join(homedir(), 'realkost-secrets/demo.env'), 'utf8'))[1].trim();
const OWNERS = ['hendra.wijaya@example.com', 'siti.rahmawati@example.com', 'bambang.prasetyo@example.com', 'dewi.lestari@example.com'];
const ADMIN = 'admin.demo@example.com';

class Session {
  constructor() { this.cookies = new Map(); this.csrf = ''; }
  async call(method, p, body, form) {
    const headers = { Origin: FRONT, Accept: 'application/json' };
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (this.csrf) headers['X-CSRF-Token'] = this.csrf;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + p, { method, headers, body: form ?? (body === undefined ? undefined : JSON.stringify(body)), signal: AbortSignal.timeout(60_000) });
    for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  async login(email, area = '') {
    const r = await this.call('POST', `/auth${area}/login`, { email, password: PASSWORD });
    if (r.status !== 200) throw new Error(`login ${email} gagal (HTTP ${r.status} ${r.json?.error?.code ?? ''})`);
    this.csrf = r.json.csrfToken;
  }
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const PALETTE = { Putra: ['#2E5A88', '#DCE8F5'], Putri: ['#A34A6B', '#F6E1E9'], Campur: ['#2F7D5B', '#DDEFE5'] };

function exterior(name, type, seed) {
  const [main, soft] = PALETTE[type] ?? PALETTE.Campur;
  const windows = [];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) {
    const lit = (row * 4 + col + seed) % 3 === 0;
    windows.push(`<rect x="${330 + col * 150}" y="${210 + row * 120}" width="90" height="70" rx="4" fill="${lit ? '#FFD27A' : '#EAF1F7'}" stroke="#ffffff" stroke-width="4"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9CC9EA"/><stop offset="1" stop-color="#E7F2FA"/></linearGradient></defs>
  <rect width="1200" height="800" fill="url(#sky)"/>
  <circle cx="1040" cy="130" r="60" fill="#FFE9A8"/>
  <rect y="640" width="1200" height="160" fill="#7FA36B"/><rect y="680" width="1200" height="120" fill="#B9B4A8"/>
  <rect x="280" y="160" width="640" height="480" fill="${soft}" stroke="${main}" stroke-width="6"/>
  <polygon points="250,170 600,60 950,170" fill="${main}"/>
  ${windows.join('\n  ')}
  <rect x="555" y="540" width="90" height="100" fill="${main}"/><circle cx="630" cy="592" r="5" fill="#FFD27A"/>
  <rect x="380" y="575" width="140" height="40" rx="6" fill="#ffffff" stroke="${main}" stroke-width="3"/>
  <text x="450" y="602" font-family="Segoe UI, Arial" font-size="20" font-weight="700" fill="${main}" text-anchor="middle">KOS ${esc(type.toUpperCase())}</text>
  <rect x="160" y="560" width="26" height="80" fill="#6B4F3A"/><circle cx="173" cy="530" r="60" fill="#4E8A55"/>
  <rect x="1010" y="560" width="26" height="80" fill="#6B4F3A"/><circle cx="1023" cy="530" r="55" fill="#5C9A5F"/>
  <rect x="0" y="730" width="1200" height="70" fill="rgba(20,33,61,.78)"/>
  <text x="40" y="775" font-family="Segoe UI, Arial" font-size="32" font-weight="600" fill="#ffffff">${esc(name)}</text>
  <text x="1160" y="775" font-family="Segoe UI, Arial" font-size="22" fill="#D7DEEA" text-anchor="end">Ilustrasi, bukan foto asli</text>
</svg>`;
}

function interior(name, type) {
  const [main, soft] = PALETTE[type] ?? PALETTE.Campur;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800">
  <rect width="1200" height="800" fill="${soft}"/><rect y="560" width="1200" height="240" fill="#D9C7A7"/>
  <rect x="760" y="120" width="300" height="260" fill="#BFE0F5" stroke="#ffffff" stroke-width="14"/>
  <line x1="910" y1="120" x2="910" y2="380" stroke="#ffffff" stroke-width="10"/>
  <rect x="120" y="420" width="460" height="170" rx="10" fill="#ffffff" stroke="${main}" stroke-width="5"/>
  <rect x="120" y="390" width="140" height="70" rx="14" fill="#F2F2F2" stroke="${main}" stroke-width="4"/>
  <rect x="270" y="440" width="310" height="150" rx="6" fill="${main}" opacity=".85"/>
  <rect x="120" y="590" width="20" height="60" fill="#6B4F3A"/><rect x="560" y="590" width="20" height="60" fill="#6B4F3A"/>
  <rect x="690" y="470" width="340" height="24" fill="#8A6A4E"/><rect x="700" y="494" width="18" height="130" fill="#8A6A4E"/><rect x="1002" y="494" width="18" height="130" fill="#8A6A4E"/>
  <rect x="860" y="410" width="90" height="60" rx="4" fill="#3A4A70"/><rect x="760" y="430" width="70" height="40" fill="#F5E6C8"/>
  <rect x="140" y="140" width="220" height="150" fill="#ffffff" stroke="#8A6A4E" stroke-width="8"/>
  <polygon points="170,260 230,190 280,240 330,200 340,260" fill="${main}" opacity=".7"/>
  <rect x="0" y="730" width="1200" height="70" fill="rgba(20,33,61,.78)"/>
  <text x="40" y="775" font-family="Segoe UI, Arial" font-size="32" font-weight="600" fill="#ffffff">${esc(name)}: kamar</text>
  <text x="1160" y="775" font-family="Segoe UI, Arial" font-size="22" fill="#D7DEEA" text-anchor="end">Ilustrasi, bukan foto asli</text>
</svg>`;
}

const jpeg = (svg) => sharp(Buffer.from(svg)).jpeg({ quality: 86 }).toBuffer();

const pending = [];
for (const [i, email] of OWNERS.entries()) {
  const owner = new Session();
  await owner.login(email);
  const { json } = await owner.call('GET', '/owner/listings');
  for (const l of json.listings) {
    if (l.status !== 'approved' || Number(l.photos) > 0) { console.log(`• ${l.id} ${l.name}: dilewati (${l.status}, ${l.photos} foto)`); continue; }
    const detail = (await owner.call('GET', `/owner/listings/${l.id}`)).json.listing;
    for (const svg of [exterior(detail.name, detail.type, i + Number(l.id)), interior(detail.name, detail.type)]) {
      const form = new FormData();
      form.append('photos', new Blob([await jpeg(svg)], { type: 'image/jpeg' }), 'ilustrasi.jpg');
      const up = await owner.call('POST', `/owner/listings/${l.id}/photos`, undefined, form);
      if (up.status !== 201) throw new Error(`unggah ${l.id} gagal (HTTP ${up.status} ${up.json?.error?.code ?? ''})`);
    }
    console.log(`✔ ${l.id} ${detail.name}: 2 foto ilustrasi diunggah pemilik`);
    pending.push(l.id);
  }
}

if (pending.length) {
  const admin = new Session();
  await admin.login(ADMIN, '/admin');
  for (const id of pending) {
    const r = await admin.call('POST', `/admin/moderation/listings/${id}/approve`, {});
    if (r.status !== 200) throw new Error(`setujui ${id} gagal (HTTP ${r.status} ${r.json?.error?.code ?? ''} ${r.json?.error?.message ?? ''})`);
    console.log(`✔ ${id}: disetujui admin demo → tayang lagi`);
  }
}
const pub = await fetch(`${BASE}/listings`).then((r) => r.json());
console.log(`Kos tayang: ${pub.items.length}; berfoto: ${pub.items.filter((x) => x.coverPhotoUrl).length}`);
