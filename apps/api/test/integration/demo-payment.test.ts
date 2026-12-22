/**
 * Pembayaran SIMULASI (PAYMENT_MODE=demo) untuk demo di hosting gratis.
 * Mode diubah di objek env selama file ini saja; aturan status tetap dijaga trigger database.
 */
import { sql } from 'kysely';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { db } from '../../src/db/database.js';
import { cleanupAuthRecords } from '../../src/jobs/booking-scheduler.js';
import { assertTestDatabase, cleanupFixtures, Client, createCustomer, createOwner, makeApp, memoryMailer, type Fixture } from '../helpers.js';
import { createApprovedListing, dbDate } from '../listing-fixtures.js';

const app = makeApp();
let owner: Fixture;
let ownerClient: Client;
const originalMode = env.PAYMENT_MODE;

beforeAll(async () => {
  await assertTestDatabase();
  owner = await createOwner();
  ownerClient = new Client(app);
  await ownerClient.signIn(owner);
});
afterAll(async () => {
  env.PAYMENT_MODE = originalMode;
  await cleanupFixtures();
});

async function awaitingBooking() {
  const { roomIds } = await createApprovedListing(owner, { price: 750_000 });
  const c = new Client(app);
  await c.signIn(await createCustomer());
  const id = (await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(5), months: 2 })).body.booking.id as string;
  expect((await ownerClient.post(`/owner/bookings/${id}/accept`)).status).toBe(200);
  return { id, c };
}

describe('Pembayaran simulasi (demo)', () => {
  it('pemilik menerima email saat ada pengajuan baru dan saat booking dibayar (tanpa kontak penyewa)', async () => {
    env.PAYMENT_MODE = 'demo';
    const { id, c } = await awaitingBooking();
    const forBooking = (kind: string) => memoryMailer.sent.filter((m) => m.to === owner.email && m.kind === kind && m.text.includes(`booking #${id}`));
    const request = forBooking('owner_booking_request');
    expect(request).toHaveLength(1);
    expect(request[0]?.text).toContain('/akun/pesanan');
    expect(request[0]?.text).toContain('Rp1.500.000');
    expect(forBooking('owner_booking_paid')).toHaveLength(0);

    expect((await c.post(`/customer/bookings/${id}/payment/demo`)).status).toBe(201);
    const paid = forBooking('owner_booking_paid');
    expect(paid).toHaveLength(1);
    expect(paid[0]?.text).toContain('SIMULASI');
    // Bayar ulang ditolak → tidak ada email kedua.
    expect((await c.post(`/customer/bookings/${id}/payment/demo`)).status).toBe(409);
    expect(forBooking('owner_booking_paid')).toHaveLength(1);
    // Privasi: email/telepon penyewa tidak ikut dikirim.
    const cust = await db.selectFrom('booking').innerJoin('customer', 'customer.cust_id', 'booking.cust_id')
      .select(['customer.cust_email', 'customer.cust_phone_num']).where('booking.booking_id', '=', id).executeTakeFirstOrThrow();
    for (const m of [...request, ...paid]) {
      expect(m.text).not.toContain(cust.cust_email);
      if (cust.cust_phone_num) expect(m.text).not.toContain(cust.cust_phone_num);
    }
  });

  it('pemilik yang emailnya belum terverifikasi tidak dikirimi email', async () => {
    env.PAYMENT_MODE = 'demo';
    const unverified = await createOwner({ verified: false });
    const { roomIds } = await createApprovedListing(unverified, { price: 750_000 });
    const c = new Client(app);
    await c.signIn(await createCustomer());
    const before = memoryMailer.sent.length;
    expect((await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(5), months: 2 })).status).toBe(201);
    expect(memoryMailer.sent.slice(before).filter((m) => m.to === unverified.email)).toHaveLength(0);
  });

  it('tidak aktif di luar mode demo (404) — tidak bisa dipicu tanpa konfigurasi eksplisit', async () => {
    env.PAYMENT_MODE = 'midtrans_sandbox';
    const { id, c } = await awaitingBooking();
    expect((await c.post(`/customer/bookings/${id}/payment/demo`)).status).toBe(404);
    env.PAYMENT_MODE = 'disabled';
    expect((await c.post(`/customer/bookings/${id}/payment/demo`)).status).toBe(404);
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('AwaitingPayment');
  });

  it('mode demo: booking Confirmed, pembayaran bertanda simulasi, nominal dari booking, tercatat di audit', async () => {
    env.PAYMENT_MODE = 'demo';
    const { id, c } = await awaitingBooking();
    const info = await c.get(`/customer/bookings/${id}/payment`);
    expect(info.body).toMatchObject({ mode: 'demo', configured: true, payment: null });

    const res = await c.post(`/customer/bookings/${id}/payment/demo`);
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({ status: 'Paid', total: 750_000, simulated: true, method: 'simulasi', redirectUrl: null });
    expect(res.body.payment.orderId).toMatch(new RegExp(`^DEMO-${id}-[0-9a-f]{8}$`));
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('Confirmed');

    const row = await db.selectFrom('payment').select(['provider', 'payment_method', 'paid_at']).where('booking_id', '=', id).executeTakeFirstOrThrow();
    expect(row.provider).toBe('demo');
    expect(row.payment_method).toBe('demo_simulation');
    expect(row.paid_at).not.toBeNull();
    const audit = await db.selectFrom('audit_log').select(['action', 'details']).where('target_type', '=', 'payment')
      .where('action', '=', 'payment.demo_paid').where(sql<string>`details->>'booking_id'`, '=', id).execute();
    expect(audit).toHaveLength(1);

    // Bayar ulang ditolak.
    expect((await c.post(`/customer/bookings/${id}/payment/demo`)).status).toBe(409);
  });

  it('dua klik bersamaan → tepat satu pembayaran', async () => {
    env.PAYMENT_MODE = 'demo';
    const { id, c } = await awaitingBooking();
    const results = await Promise.all([1, 2, 3].map(() => c.post(`/customer/bookings/${id}/payment/demo`)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const { count } = await db.selectFrom('payment').select((eb) => eb.fn.countAll<number>().as('count')).where('booking_id', '=', id).executeTakeFirstOrThrow();
    expect(Number(count)).toBe(1);
  });

  it('booking milik orang lain → 404; body dari klien ditolak; endpoint Midtrans menolak di mode demo', async () => {
    env.PAYMENT_MODE = 'demo';
    const { id, c } = await awaitingBooking();
    const other = new Client(app);
    await other.signIn(await createCustomer());
    expect((await other.post(`/customer/bookings/${id}/payment/demo`)).status).toBe(404);
    expect((await c.post(`/customer/bookings/${id}/payment/demo`, { amount: 1 })).status).toBe(400);
    const midtrans = await c.post(`/customer/bookings/${id}/payment`);
    expect(midtrans.status).toBe(409);
    expect(midtrans.body.error.code).toBe('PAYMENT_MODE_DEMO');
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('AwaitingPayment');
  });

  it('webhook Midtrans tidak bisa menyentuh pembayaran simulasi', async () => {
    env.PAYMENT_MODE = 'demo';
    const res = await request(app).post('/api/v1/payments/midtrans/notification')
      .send({ order_id: 'DEMO-1-abcdef12', status_code: '200', gross_amount: '1.00', signature_key: 'x', transaction_status: 'refund' });
    // Di mode demo Midtrans tidak terkonfigurasi → ditolak sebelum menyentuh data.
    expect(res.status).toBe(503);
  });

  it('database menolak baris demo tanpa awalan DEMO- (constraint 0008)', async () => {
    const { id } = await awaitingBooking();
    await expect(db.transaction().execute(async (trx) => {
      await trx.insertInto('payment').values({ booking_id: id, provider: 'demo', payment_status: 'Unpaid', order_id: `RK-${id}-palsu` }).execute();
    })).rejects.toThrow(/payment_demo_order_chk|tidak sedang menunggu|Pembayaran/);
  });
});

describe('Nominal yang harus dibayar', () => {
  it('panel bayar memakai tagihan pertama (sewa bulan ke-1 + deposit), bukan total seluruh masa sewa', async () => {
    const { roomIds } = await createApprovedListing(owner, { price: 750_000, deposit: 300_000 });
    const c = new Client(app);
    await c.signIn(await createCustomer());
    const id = (await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(5), months: 2 })).body.booking.id as string;
    expect((await ownerClient.post(`/owner/bookings/${id}/accept`)).status).toBe(200);
    const res = await c.get(`/customer/bookings/${id}/payment`);
    expect(res.status).toBe(200);
    expect(res.body.amountDue).toBe(1_050_000);
  });
});

describe('GET /meta/config', () => {
  it('hanya membuka batas unggahan & mode pembayaran (tanpa rahasia)', async () => {
    env.PAYMENT_MODE = 'demo';
    const res = await request(app).get('/api/v1/meta/config');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ uploads: { maxFiles: env.UPLOAD_MAX_FILES, maxMb: env.UPLOAD_MAX_MB }, payment: { mode: 'demo' } });
  });
});

describe('Pembersihan sesi & token', () => {
  it('hanya menghapus sesi/token yang sudah tidak berlaku lebih dari masa simpan', async () => {
    const cf = await createCustomer();
    const c = new Client(app);
    await c.signIn(cf);
    const old = new Date(Date.now() - 40 * 86_400_000);
    const recent = new Date(Date.now() - 2 * 86_400_000);
    const [s1, s2] = await Promise.all([1, 2].map(() => db.insertInto('auth_session').values({
      token_hash: Buffer.from(crypto.getRandomValues(new Uint8Array(32))), csrf_token: 'x'.repeat(43),
      account_type: 'customer', account_id: cf.id, expires_at: old,
      // created_at diisi DEFAULT now() di skema; untuk sesi lama diisi eksplisit (tidak ada di tipe insert aplikasi).
      ...({ created_at: new Date(old.getTime() - 86_400_000) } as object), user_agent: 'realkost-integration-test',
    }).returning('session_id').executeTakeFirstOrThrow()));
    await db.updateTable('auth_session').set({ expires_at: recent }).where('session_id', '=', s2!.session_id).execute();

    await cleanupAuthRecords();
    const left = await db.selectFrom('auth_session').select('session_id').where('session_id', 'in', [s1!.session_id, s2!.session_id]).execute();
    expect(left.map((r) => r.session_id)).toEqual([s2!.session_id]);
    // Sesi aktif tetap bisa dipakai.
    expect((await c.get('/auth/me')).status).toBe(200);
  });
});
