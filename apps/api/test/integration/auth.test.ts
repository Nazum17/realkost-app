/**
 * Registrasi, verifikasi email, login per peran, keunikan email lintas peran,
 * anti-enumerasi, lockout/rate limit, reset & ganti password.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { db } from '../../src/db/database.js';
import { isEmailTaken } from '../../src/lib/pg-errors.js';
import { hashPassword } from '../../src/lib/password.js';
import { createPublicAccount, findAccountByEmail } from '../../src/modules/auth/accounts.repository.js';
import {
  assertTestDatabase, cleanupFixtures, Client, countAccountsWithEmail, createAdminFixture, createCustomer,
  createOwner, makeApp, memoryMailer, PASSWORD, tokenFromMail, uniqueEmail,
  CLEAN_PROFILE,
} from '../helpers.js';

beforeAll(assertTestDatabase);
afterAll(cleanupFixtures);

const registerBody = (email: string, accountType: 'customer' | 'owner' = 'customer') => ({
  accountType, name: 'Rina Uji', email, phone: '081234567890', gender: accountType === 'customer' ? 'Perempuan' : undefined,
  password: PASSWORD,
});

describe('registrasi & verifikasi email', () => {
  it('customer: daftar → email verifikasi → belum bisa login → verifikasi → login', async () => {
    const c = new Client();
    const email = uniqueEmail('reg');
    const reg = await c.post('/auth/register', registerBody(email));
    expect(reg.status).toBe(202);

    const account = await findAccountByEmail(email);
    expect(account?.type).toBe('customer');
    expect(account?.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(account?.passwordHash).not.toContain(PASSWORD);

    const early = await c.login(email);
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    const token = tokenFromMail(email, 'verify_email');
    expect((await c.post('/auth/verify-email', { token })).status).toBe(200);
    // Token sekali pakai.
    expect((await c.post('/auth/verify-email', { token })).body.error.code).toBe('TOKEN_INVALID');

    const ok = await c.login(email);
    expect(ok.status).toBe(200);
    expect(ok.body.account).toMatchObject({ type: 'customer', email, emailVerified: true });
    expect(ok.body.account).not.toHaveProperty('passwordHash');
  });

  it('owner bisa mendaftar; gender diabaikan untuk owner', async () => {
    const email = uniqueEmail('regown');
    const res = await new Client().post('/auth/register', { ...registerBody(email, 'owner'), gender: 'Laki-laki' });
    expect(res.status).toBe(202);
    const a = await findAccountByEmail(email);
    expect(a?.type).toBe('owner');
  });

  it('email dinormalkan (huruf besar & spasi) sebelum disimpan', async () => {
    const email = uniqueEmail('norm');
    await new Client().post('/auth/register', registerBody(`  ${email.toUpperCase()} `));
    expect(await countAccountsWithEmail(email)).toBe(1);
  });

  it('menolak input tidak valid dan field tak dikenal', async () => {
    const c = new Client();
    const bad = await c.post('/auth/register', { ...registerBody(uniqueEmail('bad')), password: 'pendek' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    const extra = await c.post('/auth/register', { ...registerBody(uniqueEmail('x')), accountType: 'admin' });
    expect(extra.status).toBe(400);
    const role = await c.post('/auth/register', { ...registerBody(uniqueEmail('x')), role: 'super_admin' });
    expect(role.status).toBe(400);
    const pwEmail = await c.post('/auth/register', { ...registerBody('rinauji@test.realkost.invalid'), password: 'rinauji-1234567' });
    expect(pwEmail.status).toBe(400);
  });

  it('kirim ulang verifikasi menjawab sama untuk email terdaftar maupun tidak', async () => {
    const c = new Client();
    const unverified = await createCustomer({ verified: false });
    const a = await c.post('/auth/verify-email/resend', { email: unverified.email });
    const b = await c.post('/auth/verify-email/resend', { email: uniqueEmail('ghost') });
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect(a.body).toEqual(b.body);
    expect(memoryMailer.last(unverified.email, 'verify_email')).toBeDefined();
  });
});

describe('keunikan email lintas peran', () => {
  it('daftar dengan email milik owner/admin: respons generik, tidak ada akun baru, pemilik email diberi tahu', async () => {
    const owner = await createOwner();
    const admin = await createAdminFixture('moderator');
    for (const taken of [owner.email, admin.email, owner.email.toUpperCase()]) {
      const res = await new Client().post('/auth/register', registerBody(taken, 'customer'));
      expect(res.status).toBe(202);
      expect(res.body.message).toMatch(/Kalau email ini belum terdaftar/);
    }
    expect(await countAccountsWithEmail(owner.email)).toBe(1);
    expect(await countAccountsWithEmail(admin.email)).toBe(1);
    expect(memoryMailer.last(owner.email, 'register_attempt_existing')).toBeDefined();
  });

  it('respons daftar untuk email baru dan email terpakai identik (anti-enumerasi)', async () => {
    const owner = await createOwner();
    const fresh = await new Client().post('/auth/register', registerBody(uniqueEmail('fresh')));
    const taken = await new Client().post('/auth/register', registerBody(owner.email));
    expect(taken.status).toBe(fresh.status);
    expect(taken.body).toEqual(fresh.body);
  });

  it('DATABASE menolak email ganda lintas tabel walau aplikasi dilewati', async () => {
    const owner = await createOwner();
    const hash = await hashPassword(PASSWORD);
    const err = await createPublicAccount({ type: 'customer', email: owner.email, name: 'Langsung DB', phone: null, passwordHash: hash, gender: null })
      .then(() => null, (e: unknown) => e);
    expect(isEmailTaken(err)).toBe(true);
    const err2 = await sql`insert into admin (admin_email, admin_name, admin_role, admin_password) values (${owner.email}, 'X', 'moderator', ${hash})`
      .execute(db).then(() => null, (e: unknown) => e);
    expect(isEmailTaken(err2)).toBe(true);
  });

  it('DATABASE menolak password yang bukan hash argon2id', async () => {
    const err = await sql`insert into customer (cust_email, cust_name, cust_password) values (${uniqueEmail('plain')}, 'Plain', 'password123')`
      .execute(db).then(() => null, (e: { code?: string }) => e);
    expect((err as { code?: string })?.code).toBe('23514'); // check_violation
  });
});

describe('login per peran & pemisahan area', () => {
  it('customer dan owner masuk lewat /auth/login', async () => {
    for (const f of [await createCustomer(), await createOwner()]) {
      const c = new Client();
      const res = await c.signIn(f);
      expect(res.body.account.type).toBe(f.type);
      const me = await c.get('/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.account.id).toBe(f.id);
    }
  });

  it('moderator dan super admin masuk lewat /auth/admin/login', async () => {
    for (const role of ['moderator', 'super_admin'] as const) {
      const f = await createAdminFixture(role);
      const res = await new Client().signIn(f);
      expect(res.body.account).toMatchObject({ type: 'admin', role });
    }
  });

  it('admin tidak bisa masuk lewat halaman publik; customer tidak bisa lewat halaman admin', async () => {
    const admin = await createAdminFixture('super_admin');
    const cust = await createCustomer();
    const a = await new Client().login(admin.email, PASSWORD);
    expect(a.status).toBe(401);
    expect(a.body.error.code).toBe('INVALID_CREDENTIALS');
    const b = await new Client().login(cust.email, PASSWORD, { admin: true });
    expect(b.status).toBe(401);
  });

  it('pesan gagal sama untuk password salah dan email tidak terdaftar', async () => {
    const cust = await createCustomer();
    const wrong = await new Client().login(cust.email, 'Password-Salah-123');
    const ghost = await new Client().login(uniqueEmail('ghost'), 'Password-Salah-123');
    expect(wrong.status).toBe(401);
    expect(ghost.status).toBe(401);
    expect(wrong.body.error.message).toBe(ghost.body.error.message);
  });

  // Butuh akun dummy hasil seed dev (tidak ada di database bersih).
  it.skipIf(CLEAN_PROFILE)('akun dummy hasil seed bisa masuk dengan password seed (argon2id), bukan dengan teks lama', async () => {
    const seedPassword = process.env.SEED_DEV_PASSWORD;
    expect(seedPassword, 'jalankan npm run db:seed:dev').toBeTruthy();
    const dummy = await db.selectFrom('customer').select('cust_email').where('cust_email', 'not like', '%@test.realkost.invalid')
      .orderBy('cust_id').executeTakeFirstOrThrow();
    const ok = await new Client().login(dummy.cust_email, seedPassword!);
    expect(ok.status).toBe(200);
    const { rows } = await sql<{ n: number }>`
      select (select count(*) from customer where cust_password not like '$argon2id$%')
           + (select count(*) from owner where owner_password not like '$argon2id$%')
           + (select count(*) from admin where admin_password not like '$argon2id$%') as n`.execute(db);
    expect(Number(rows[0]?.n)).toBe(0);
  });
});

describe('lockout & rate limit', () => {
  it('5 kali gagal → dikunci 15 menit, bahkan password benar ditolak; kunci tersimpan di database', async () => {
    const cust = await createCustomer();
    const c = new Client();
    for (let i = 0; i < 5; i++) expect((await c.login(cust.email, `Salah-Password-${i}`)).status).toBe(401);
    const blocked = await c.login(cust.email, PASSWORD);
    expect(blocked.status).toBe(429);

    // Instance app baru (rate limiter memori kosong): kunci di database tetap berlaku.
    const fresh = await new Client(makeApp()).login(cust.email, PASSWORD);
    expect(fresh.status).toBe(429);
    const row = await db.selectFrom('customer').select('locked_until').where('cust_id', '=', cust.id).executeTakeFirstOrThrow();
    expect(row.locked_until!.getTime()).toBeGreaterThan(Date.now());
  });

  it('email tidak terdaftar juga mendapat 429 di percobaan yang sama (tidak membocorkan keberadaan akun)', async () => {
    const c = new Client();
    const ghost = uniqueEmail('ghost');
    for (let i = 0; i < 5; i++) expect((await c.login(ghost, `Salah-Password-${i}`)).status).toBe(401);
    expect((await c.login(ghost, 'Salah-Password-x')).status).toBe(429);
  });

  it('login berhasil mengatur ulang hitungan gagal', async () => {
    const cust = await createCustomer();
    const c = new Client();
    for (let i = 0; i < 3; i++) await c.login(cust.email, 'Salah-Password-1');
    expect((await c.login(cust.email)).status).toBe(200);
    const row = await db.selectFrom('customer').select('failed_login_count').where('cust_id', '=', cust.id).executeTakeFirstOrThrow();
    expect(row.failed_login_count).toBe(0);
  });

  it('batas per IP berlaku', async () => {
    const c = new Client(makeApp({ authLimits: { perIp: 3 } }));
    for (let i = 0; i < 3; i++) await c.login(uniqueEmail('ip'), 'Salah-Password-1');
    expect((await c.login(uniqueEmail('ip'), 'Salah-Password-1')).status).toBe(429);
  });

  it('lupa password dibatasi per email (anti banjir email)', async () => {
    const cust = await createCustomer();
    const c = new Client(makeApp({ authLimits: { mailPerEmail: 2 } }));
    expect((await c.post('/auth/password/forgot', { email: cust.email })).status).toBe(202);
    expect((await c.post('/auth/password/forgot', { email: cust.email })).status).toBe(202);
    expect((await c.post('/auth/password/forgot', { email: cust.email })).status).toBe(429);
  });
});

describe('reset & ganti password', () => {
  it('lupa password: respons generik; reset mencabut semua sesi; password lama tak berlaku', async () => {
    const cust = await createCustomer();
    const device1 = new Client();
    await device1.signIn(cust);

    const anon = new Client();
    const a = await anon.post('/auth/password/forgot', { email: cust.email });
    const b = await anon.post('/auth/password/forgot', { email: uniqueEmail('ghost') });
    expect(a.status).toBe(202);
    expect(a.body).toEqual(b.body);

    const token = tokenFromMail(cust.email, 'reset_password');
    const newPassword = 'Password-Baru-Sekali-99';
    expect((await anon.post('/auth/password/reset', { token, password: newPassword })).status).toBe(200);
    expect((await anon.post('/auth/password/reset', { token, password: newPassword })).status).toBe(400); // sekali pakai

    expect((await device1.get('/auth/me')).status).toBe(401);
    expect((await new Client().login(cust.email, PASSWORD)).status).toBe(401);
    expect((await new Client().login(cust.email, newPassword)).status).toBe(200);
  });

  it('token reset kedaluwarsa ditolak', async () => {
    const cust = await createCustomer();
    await new Client().post('/auth/password/forgot', { email: cust.email });
    const token = tokenFromMail(cust.email, 'reset_password');
    await sql`update auth_token set created_at = now() - interval '2 hours', expires_at = now() - interval '1 minute'
              where account_type = 'customer' and account_id = ${cust.id}`.execute(db);
    const res = await new Client().post('/auth/password/reset', { token, password: 'Password-Baru-Sekali-99' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('ganti password: perlu password lama; perangkat lain keluar, perangkat ini tetap masuk', async () => {
    const cust = await createCustomer();
    const here = new Client();
    const other = new Client();
    await here.signIn(cust);
    await other.signIn(cust);

    const wrong = await here.post('/account/password', { currentPassword: 'bukan-password-lama', newPassword: 'Password-Baru-Sekali-99' });
    expect(wrong.status).toBe(400);

    const ok = await here.post('/account/password', { currentPassword: PASSWORD, newPassword: 'Password-Baru-Sekali-99' });
    expect(ok.status).toBe(200);
    expect(ok.body.signedOutSessions).toBe(1);
    expect((await here.get('/auth/me')).status).toBe(200);
    expect((await other.get('/auth/me')).status).toBe(401);
  });

  it('undangan admin: admin baru membuat password sendiri lewat link', async () => {
    const sup = await createAdminFixture('super_admin');
    const c = new Client();
    await c.signIn(sup);
    const email = uniqueEmail('invite');
    const created = await c.post('/admin/admins', { email, name: 'Moderator Baru', role: 'moderator' });
    expect(created.status).toBe(201);

    // Belum bisa masuk: password acak yang tidak diketahui siapa pun.
    expect((await new Client().login(email, PASSWORD, { admin: true })).status).toBe(401);
    const token = tokenFromMail(email, 'admin_invite');
    expect((await new Client().post('/auth/password/reset', { token, password: 'Password-Admin-Baru-1' })).status).toBe(200);
    const login = await new Client().login(email, 'Password-Admin-Baru-1', { admin: true });
    expect(login.status).toBe(200);
    expect(login.body.account.role).toBe('moderator');
  });
});
