/**
 * Utilitas tes integrasi. Tes berjalan terhadap PostgreSQL sungguhan — tanpa mock — di database uji
 * SEKALI PAKAI (realkost_test = salinan realkost_dev, atau realkost_clean_test = hasil bootstrap bersih).
 *  - Penjaga: hanya berjalan bila NODE_ENV=test dan database adalah salah satu database uji itu.
 *  - Semua akun buatan tes memakai domain @test.realkost.invalid dan dihapus di akhir (cleanupFixtures).
 *  - Sesi yang dibuat tes untuk akun dummy hasil seed juga dihapus.
 */
import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { UPLOAD_ROOT } from '../src/lib/uploads.js';
import { sql } from 'kysely';
import request from 'supertest';
import { createApp, type AppOptions } from '../src/app.js';
import { env } from '../src/config/env.js';
import { db } from '../src/db/database.js';
import type { AccountType, AdminRole } from '../src/db/types.js';
import { MemoryMailer, mailer } from '../src/lib/mailer.js';
import { hashPassword } from '../src/lib/password.js';
import { createAdmin, createPublicAccount, updateAccount } from '../src/modules/auth/accounts.repository.js';

export const TEST_DATABASES = new Set(['realkost_test', 'realkost_clean_test', 'realkost_ci_test']);
/** true bila database uji tidak berisi data lama (hasil bootstrap bersih). Lihat test/setup-env.ts. */
export const CLEAN_PROFILE = process.env.TEST_DB_PROFILE === 'clean';

export const TEST_DOMAIN = 'test.realkost.invalid';
export const PASSWORD = 'Uji-Password-Kuat-2026';
export const ORIGIN = env.CORS_ORIGIN;
export const TEST_USER_AGENT = 'realkost-integration-test';
export const memoryMailer = mailer as MemoryMailer;

export async function assertTestDatabase() {
  if (env.NODE_ENV !== 'test') throw new Error('Tes integrasi hanya berjalan dengan NODE_ENV=test.');
  if (!(mailer instanceof MemoryMailer)) throw new Error('Tes integrasi wajib memakai MAIL_TRANSPORT=memory.');
  const { rows } = await sql<{ db: string }>`select current_database() as db`.execute(db);
  if (!TEST_DATABASES.has(rows[0]?.db ?? '')) {
    throw new Error(`Tes integrasi hanya boleh berjalan di database uji (${[...TEST_DATABASES].join(', ')}), bukan ${rows[0]?.db}. Jalankan npm run db:test:prepare.`);
  }
}

export const uniqueEmail = (label: string) => `${label}-${randomBytes(5).toString('hex')}@${TEST_DOMAIN}`;

/** Batas longgar agar skenario lain tidak terkena rate limit; tes rate limit membuat app sendiri. */
export const makeApp = (opts: AppOptions = {}) =>
  createApp({ authLimits: { perIp: 10_000, perEmail: 5, mailPerEmail: 100, ...opts.authLimits } });

let sharedHash: Promise<string> | null = null;
const fixtureHash = () => (sharedHash ??= hashPassword(PASSWORD));

export interface Fixture {
  type: AccountType;
  id: string;
  email: string;
  role?: AdminRole;
}

export async function createCustomer(opts: { verified?: boolean; label?: string } = {}): Promise<Fixture> {
  const email = uniqueEmail(opts.label ?? 'cust');
  const id = await createPublicAccount({ type: 'customer', email, name: 'Pelanggan Uji', phone: '081200000001', passwordHash: await fixtureHash(), gender: 'Perempuan' });
  if (opts.verified !== false) await updateAccount('customer', id, { emailVerifiedAt: new Date() });
  return { type: 'customer', id, email };
}

export async function createOwner(opts: { verified?: boolean } = {}): Promise<Fixture> {
  const email = uniqueEmail('owner');
  const id = await createPublicAccount({ type: 'owner', email, name: 'Pemilik Uji', phone: '081200000002', passwordHash: await fixtureHash(), gender: null });
  if (opts.verified !== false) await updateAccount('owner', id, { emailVerifiedAt: new Date() });
  return { type: 'owner', id, email };
}

export async function createAdminFixture(role: AdminRole): Promise<Fixture> {
  const email = uniqueEmail(role === 'super_admin' ? 'super' : 'mod');
  const id = await createAdmin({ email, name: `Admin Uji ${role}`, role, passwordHash: await fixtureHash(), createdBy: null });
  await updateAccount('admin', id, { passwordChangedAt: new Date() });
  return { type: 'admin', id, email, role };
}

/**
 * Klien HTTP dengan cookie jar (supertest agent). Request yang mengubah data otomatis membawa
 * header Origin dan X-CSRF-Token seperti browser + frontend sungguhan.
 */
export class Client {
  readonly agent: ReturnType<typeof request.agent>;
  csrfToken: string | null = null;
  constructor(readonly app = makeApp()) {
    this.agent = request.agent(app);
  }
  get(path: string) {
    return this.agent.get(`/api/v1${path}`).set('User-Agent', TEST_USER_AGENT);
  }
  private unsafe(method: 'post' | 'patch' | 'put' | 'delete', path: string, body?: unknown) {
    let r = this.agent[method](`/api/v1${path}`).set('Origin', ORIGIN).set('User-Agent', TEST_USER_AGENT);
    if (this.csrfToken) r = r.set('X-CSRF-Token', this.csrfToken);
    return body === undefined ? r : r.send(body as object);
  }
  post(path: string, body?: unknown) {
    return this.unsafe('post', path, body ?? {});
  }
  patch(path: string, body?: unknown) {
    return this.unsafe('patch', path, body ?? {});
  }
  put(path: string, body?: unknown) {
    return this.unsafe('put', path, body ?? {});
  }
  /** Unggah file multipart (foto). */
  upload(path: string, files: { name: string; data: Buffer; type?: string }[], field = 'photos') {
    let r = this.agent.post(`/api/v1${path}`).set('Origin', ORIGIN).set('User-Agent', TEST_USER_AGENT);
    if (this.csrfToken) r = r.set('X-CSRF-Token', this.csrfToken);
    for (const f of files) r = r.attach(field, f.data, { filename: f.name, contentType: f.type ?? 'image/jpeg' });
    return r;
  }
  delete(path: string) {
    return this.unsafe('delete', path);
  }
  async login(email: string, password = PASSWORD, opts: { admin?: boolean; rememberMe?: boolean } = {}) {
    const res = await this.post(opts.admin ? '/auth/admin/login' : '/auth/login', { email, password, rememberMe: opts.rememberMe ?? false });
    if (res.status === 200) this.csrfToken = res.body.csrfToken;
    return res;
  }
  /** Masuk dan pastikan berhasil. */
  async signIn(f: Fixture, opts: { rememberMe?: boolean } = {}) {
    const res = await this.login(f.email, PASSWORD, { admin: f.type === 'admin', ...opts });
    if (res.status !== 200) throw new Error(`Login fixture gagal: ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  }
}

/** Token dari link di email terakhir (memory mailer). */
export function tokenFromMail(to: string, kind: Parameters<MemoryMailer['last']>[1]): string {
  const mail = memoryMailer.last(to, kind);
  if (!mail) throw new Error(`Tidak ada email ${kind} untuk ${to}`);
  const m = mail.text.match(/token=([^\s]+)/);
  if (!m?.[1]) throw new Error('Token tidak ditemukan di email');
  return decodeURIComponent(m[1]);
}

/** Sesi aktif terbaru milik sebuah akun (untuk memanipulasi waktu di tes kedaluwarsa). */
export async function latestSessionId(f: Fixture) {
  const row = await db.selectFrom('auth_session').select('session_id')
    .where('account_type', '=', f.type).where('account_id', '=', f.id)
    .orderBy('created_at', 'desc').executeTakeFirstOrThrow();
  return row.session_id;
}

/**
 * Menghapus semua data buatan tes. Urutan mengikuti foreign key.
 * Booking, pembayaran, riwayat, notifikasi, dan audit bersifat append-only: penghapusan hanya
 * mungkin di transaksi ini dengan realkost.allow_purge='on' (tidak pernah dipakai aplikasi).
 */
export async function cleanupFixtures() {
  const like = `%@${TEST_DOMAIN}`;
  await db.transaction().execute(async (trx) => {
    await sql`select set_config('realkost.allow_purge', 'on', true), set_config('realkost.actor_type', 'system', true)`.execute(trx);
    await sql`create temp table t_cust on commit drop as select cust_id as id from customer where cust_email like ${like}`.execute(trx);
    await sql`create temp table t_owner on commit drop as select owner_id as id from owner where owner_email like ${like}`.execute(trx);
    await sql`create temp table t_admin on commit drop as select admin_id as id from admin where admin_email like ${like}`.execute(trx);
    await sql`create temp table t_house on commit drop as select b_house_id as id from boardinghouse where owner_id in (select id from t_owner)`.execute(trx);
    await sql`create temp table t_booking on commit drop as
      select b.booking_id as id from booking b join room r on r.room_id = b.room_id
      where b.cust_id in (select id from t_cust) or r.b_house_id in (select id from t_house)`.execute(trx);
    await sql`create temp table t_payment on commit drop as select payment_id as id, order_id from payment where booking_id in (select id from t_booking)`.execute(trx);
    await sql`create temp table t_review on commit drop as
      select review_id as id from customerreview where cust_id in (select id from t_cust) or b_house_id in (select id from t_house)`.execute(trx);

    await sql`delete from review_report where review_id in (select id from t_review)
      or (reporter_type = 'customer' and reporter_id in (select id from t_cust))
      or (reporter_type = 'owner' and reporter_id in (select id from t_owner))`.execute(trx);
    await sql`delete from customerreview where review_id in (select id from t_review)`.execute(trx);
    await sql`delete from payment_notification where order_id in (select order_id from t_payment where order_id is not null)
      or order_id like 'RK-TEST-%'`.execute(trx);
    // M10: pesan chat ikut terhapus lewat CASCADE.
    await sql`delete from conversation where cust_id in (select id from t_cust) or b_house_id in (select id from t_house)`.execute(trx);
    // M11: riwayat tanggapan ikut terhapus lewat CASCADE.
    await sql`delete from complaint where booking_id in (select id from t_booking)`.execute(trx);
    await sql`delete from rent_invoice where booking_id in (select id from t_booking)`.execute(trx);
    await sql`delete from payment where payment_id in (select id from t_payment)`.execute(trx);
    await sql`delete from booking where booking_id in (select id from t_booking)`.execute(trx);
    await sql`delete from audit_log where
         (actor_type = 'customer' and actor_id in (select id from t_cust))
      or (actor_type = 'owner' and actor_id in (select id from t_owner))
      or (actor_type = 'admin' and actor_id in (select id from t_admin))
      or (target_type = 'listing' and target_id in (select id from t_house))
      or (target_type = 'payment' and target_id in (select id from t_payment))
      or (target_type in ('review', 'review_report') and details->>'review_id' in (select id from t_review))
      or (target_type = 'review' and target_id in (select id from t_review))
      or (target_type in ('customer', 'owner', 'admin') and target_id in (select id from t_cust union select id from t_owner union select id from t_admin))`.execute(trx);
    await sql`delete from roomphoto where b_house_id in (select id from t_house)`.execute(trx);
    await sql`delete from room where b_house_id in (select id from t_house)`.execute(trx);
    await sql`delete from boardinghouse where b_house_id in (select id from t_house)`.execute(trx);
  });
  // Sesi/token akun uji ikut terhapus lewat CASCADE dari email_registry.
  await db.deleteFrom('customer').where('cust_email', 'like', like).execute();
  await db.deleteFrom('owner').where('owner_email', 'like', like).execute();
  // Admin uji yang dibuat admin uji lain dihapus lebih dulu (created_by RESTRICT).
  await sql`delete from admin where admin_email like ${like} and created_by in (select admin_id from admin where admin_email like ${like})`.execute(db);
  await db.deleteFrom('admin').where('admin_email', 'like', like).execute();
  // Sesi yang dibuat tes untuk akun dummy seed / admin dev.
  await db.deleteFrom('auth_session').where('user_agent', '=', TEST_USER_AGENT).execute();
  // Hanya folder unggahan khusus tes yang dihapus; folder unggahan dev tidak pernah disentuh.
  if (/[\\/]test-uploads[\\/]?$/.test(UPLOAD_ROOT)) await rm(UPLOAD_ROOT, { recursive: true, force: true });
}

export async function countAccountsWithEmail(email: string) {
  const { rows } = await sql<{ n: number }>`
    select (select count(*) from customer where cust_email = ${email})
         + (select count(*) from owner where owner_email = ${email})
         + (select count(*) from admin where admin_email = ${email}) as n`.execute(db);
  return Number(rows[0]?.n ?? 0);
}
