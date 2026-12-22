/**
 * Bersama untuk skrip data demo: target (lokal / preview; produksi ditolak), sesi website, koneksi database.
 * Password akun demo & URL database dibaca dari realkost-secrets dan tidak pernah dicetak.
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const requireApi = createRequire(path.join(root, 'apps/api/package.json'));

const TARGETS = { 'http://localhost:5173': 'local', 'https://preview.realkost.pages.dev': 'preview' };

export function secret(file, key) {
  return new RegExp(`^${key}=(.*)$`, 'm').exec(readFileSync(path.join(homedir(), 'realkost-secrets', file), 'utf8'))?.[1].trim();
}

/**
 * Frontend → target. Produksi ditolak, kecuali skrip yang mengizinkannya (allowProduction) dijalankan
 * dengan flag --production yang eksplisit.
 */
export function resolveTarget(script, { allowProduction = false } = {}) {
  const front = (process.argv[2] ?? '').replace(/\/$/, '');
  if (front === 'https://realkost.pages.dev') {
    if (allowProduction && process.argv.includes('--production')) return { front, target: 'production', base: `${front}/api/v1` };
    console.error(`${script}: produksi ${allowProduction ? 'butuh flag --production' : 'tidak diizinkan'}`);
    process.exit(1);
  }
  const target = TARGETS[front];
  if (!target) {
    console.error(`pakai: ${script} http://localhost:5173 | https://preview.realkost.pages.dev  (produksi tidak diizinkan)`);
    process.exit(1);
  }
  return { front, target, base: `${front}/api/v1` };
}

function databaseUrl(target) {
  if (target === 'preview') return secret('neon.preview.env', 'PREVIEW_OWNER_URL');
  if (target === 'production') {
    // URL pemilik cabang Neon production diambil dari Neon CLI (tidak disimpan, tidak dicetak).
    const r = spawnSync('neon', ['connection-string', 'production', '--project-id', 'flat-water-83526453', '--role-name', 'neondb_owner', '--database-name', 'realkost'], { shell: true, encoding: 'utf8' });
    const url = r.stdout.trim().split(/\r?\n/).pop();
    if (r.status !== 0 || !/^postgres(ql)?:\/\//.test(url ?? '')) throw new Error('URL database produksi tidak bisa diambil');
    return url;
  }
  const env = Object.fromEntries(readFileSync(path.join(root, 'apps/api/.env'), 'utf8').split(/\r?\n/)
    .map((l) => /^\s*([A-Z_]+)\s*=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
  const u = new URL(env.DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('DATABASE_URL lokal bukan localhost');
  u.pathname = '/realkost_demo';
  return u.toString();
}

export async function openDb(target) {
  const pg = requireApi('pg');
  const db = new pg.Client({ connectionString: databaseUrl(target), ssl: target === 'local' ? undefined : { rejectUnauthorized: true } });
  await db.connect();
  /** Transaksi dengan aktor `system` (trigger audit & aturan peran membaca nilai ini). */
  db.asSystem = async (fn) => {
    await db.query('begin');
    try {
      await db.query("select set_config('realkost.actor_type', 'system', true), set_config('realkost.actor_id', '', true)");
      const r = await fn();
      await db.query('commit');
      return r;
    } catch (e) { await db.query('rollback'); throw e; }
  };
  return db;
}

export class Session {
  constructor(base, front) { this.base = base; this.front = front; this.cookies = new Map(); this.csrf = ''; }
  async call(method, p, body, form) {
    const headers = { Origin: this.front, Accept: 'application/json' };
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (this.csrf) headers['X-CSRF-Token'] = this.csrf;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(this.base + p, { method, headers, body: form ?? (body === undefined ? undefined : JSON.stringify(body)), signal: AbortSignal.timeout(90_000) });
    for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  /** Panggilan yang wajib berhasil; pesan galat tanpa data rahasia. */
  async ok(method, p, body, expect = [200, 201]) {
    const r = await this.call(method, p, body);
    if (!expect.includes(r.status)) throw new Error(`${method} ${p} gagal (HTTP ${r.status} ${r.json?.error?.code ?? ''} ${r.json?.error?.message ?? ''})`);
    return r.json;
  }
  async login(email, area = '') {
    const r = await this.call('POST', `/auth${area}/login`, { email, password: secret('demo.env', 'DEMO_PASSWORD') });
    if (r.status !== 200) throw new Error(`login ${email} gagal (HTTP ${r.status} ${r.json?.error?.code ?? ''})`);
    this.csrf = r.json.csrfToken;
    return this;
  }
}
