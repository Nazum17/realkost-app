/**
 * Pembayaran (Midtrans Sandbox) & ulasan.
 * Yang diganti di tes HANYA panggilan HTTP keluar ke Midtrans (gateway tiruan). Signature,
 * nominal, idempotensi, dan perubahan status memakai kode & trigger produksi.
 */
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../src/db/database.js';
import { advanceBookings } from '../../src/jobs/booking-scheduler.js';
import { expectedSignature, setGatewayForTests, type MidtransStatus, type PaymentGateway } from '../../src/modules/payment/midtrans.gateway.js';
import { assertTestDatabase, cleanupFixtures, Client, createAdminFixture, createCustomer, createOwner, makeApp, memoryMailer, type Fixture } from '../helpers.js';
import { createApprovedListing, createCompletedBooking, dbDate } from '../listing-fixtures.js';

const app = makeApp();
let owner: Fixture;
let ownerClient: Client;

const providerStatus = new Map<string, MidtransStatus>();
const fakeGateway: PaymentGateway = {
  async createSnapTransaction(req) {
    return { token: `tok-${req.orderId}`, redirectUrl: `https://app.sandbox.midtrans.com/snap/v4/redirection/${req.orderId}` };
  },
  async getStatus(orderId) {
    return providerStatus.get(orderId) ?? { order_id: orderId, transaction_status: 'pending', status_code: '201', gross_amount: '0.00' };
  },
};

beforeAll(async () => {
  await assertTestDatabase();
  setGatewayForTests(fakeGateway);
  owner = await createOwner();
  ownerClient = new Client(app);
  await ownerClient.signIn(owner);
});
afterEach(() => providerStatus.clear());
afterAll(async () => {
  setGatewayForTests(null);
  await cleanupFixtures();
});

function notification(orderId: string, status: string, amount: string, extra: Partial<MidtransStatus> = {}): MidtransStatus {
  const statusCode = status === 'settlement' || status === 'capture' ? '200' : status === 'pending' ? '201' : '202';
  return {
    order_id: orderId, transaction_status: status, status_code: statusCode, gross_amount: amount,
    transaction_id: `trx-${orderId}`, payment_type: 'bank_transfer', fraud_status: 'accept',
    signature_key: expectedSignature(orderId, statusCode, amount), ...extra,
  };
}
// Webhook dikirim server Midtrans: tanpa cookie, tanpa Origin, tanpa CSRF token.
const webhook = (body: unknown) => request(app).post('/api/v1/payments/midtrans/notification').send(body as object);

async function awaitingBooking(startOffset = 7) {
  const { roomIds } = await createApprovedListing(owner, { price: 1_000_000 });
  const cf = await createCustomer();
  const c = new Client(app);
  await c.signIn(cf);
  const id = (await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(startOffset), months: 2 })).body.booking.id as string;
  await ownerClient.post(`/owner/bookings/${id}/accept`);
  return { id, c, cf, roomId: roomIds[0]! };
}

describe('Pembayaran Midtrans Sandbox', () => {
  it('tagihan dibuat dari nominal booking; dipakai ulang bila masih berlaku', async () => {
    const { id, c } = await awaitingBooking();
    const res = await c.post(`/customer/bookings/${id}/payment`);
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({ status: 'Unpaid', total: 1_000_000 });
    expect(res.body.payment.orderId).toMatch(new RegExp(`^RK-${id}-[0-9a-f]{8}$`));
    expect(res.body.payment.redirectUrl).toMatch(/^https:\/\/app\.sandbox\.midtrans\.com\//);
    const again = await c.post(`/customer/bookings/${id}/payment`);
    expect(again.body.payment.orderId).toBe(res.body.payment.orderId);
    // Nominal dari klien ditolak.
    expect((await c.post(`/customer/bookings/${id}/payment`, { amount: 1 })).status).toBe(400);
  });

  it('tagihan tidak bisa dibuat untuk booking yang belum diterima pemilik / milik orang lain', async () => {
    const { roomIds } = await createApprovedListing(owner);
    const c = new Client(app);
    await c.signIn(await createCustomer());
    const id = (await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(3), months: 1 })).body.booking.id;
    expect((await c.post(`/customer/bookings/${id}/payment`)).status).toBe(409);
    const other = new Client(app);
    await other.signIn(await createCustomer());
    expect((await other.post(`/customer/bookings/${id}/payment`)).status).toBe(404);
  });

  it('webhook dengan signature salah ditolak & dicatat; status tidak berubah', async () => {
    const { id, c } = await awaitingBooking();
    const { orderId } = (await c.post(`/customer/bookings/${id}/payment`)).body.payment;
    const forged = { ...notification(orderId, 'settlement', '1000000.00'), signature_key: 'a'.repeat(128) };
    const res = await webhook(forged);
    expect(res.status).toBe(403);
    const log = await db.selectFrom('payment_notification').select(['outcome', 'signature_valid']).where('order_id', '=', orderId).execute();
    expect(log).toEqual([{ outcome: 'rejected_signature', signature_valid: false }]);
    // Payload dari pengirim tak terverifikasi hanya disimpan ringkas (tanpa isi lengkap / signature).
    const stored = await db.selectFrom('payment_notification').select('payload').where('order_id', '=', orderId).executeTakeFirstOrThrow();
    expect(stored.payload).toEqual({ source: 'webhook', order_id: orderId, transaction_status: 'settlement', truncated: true });
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('AwaitingPayment');
  });

  it('nominal berbeda ditolak walau signature valid', async () => {
    const { id, c } = await awaitingBooking();
    const { orderId } = (await c.post(`/customer/bookings/${id}/payment`)).body.payment;
    const res = await webhook(notification(orderId, 'settlement', '1000.00'));
    expect(res.body.outcome).toBe('rejected_amount');
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('AwaitingPayment');
  });

  it('settlement valid → Paid & booking Confirmed; notifikasi ulang idempotent; lalu Active oleh penjadwal', async () => {
    const { id, c } = await awaitingBooking(0);
    const { orderId } = (await c.post(`/customer/bookings/${id}/payment`)).body.payment;
    const n = notification(orderId, 'settlement', '1000000.00');
    const first = await webhook(n);
    expect(first.status).toBe(200);
    expect(first.body.outcome).toBe('applied');
    const second = await webhook(n);
    expect(second.body.outcome).toBe('duplicate');
    // Pemilik diberi tahu tepat sekali walau notifikasi Midtrans datang dua kali.
    const paidMails = memoryMailer.sent.filter((m) => m.to === owner.email && m.kind === 'owner_booking_paid' && m.subject.includes(`#${id} `));
    expect(paidMails).toHaveLength(1);
    expect(paidMails[0]?.text).not.toContain('SIMULASI');

    const detail = (await c.get(`/customer/bookings/${id}`)).body.booking;
    expect(detail.status).toBe('Confirmed');
    expect(detail.payment).toMatchObject({ status: 'Paid', provider: 'midtrans', method: 'bank_transfer' });
    const paid = await db.selectFrom('payment').select(['payment_status']).where('booking_id', '=', id).where('payment_status', '=', 'Paid').execute();
    expect(paid).toHaveLength(1);

    await advanceBookings();
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('Active');
    const room = await db.selectFrom('room').innerJoin('booking', 'booking.room_id', 'room.room_id')
      .select('room.room_status').where('booking.booking_id', '=', id).executeTakeFirstOrThrow();
    expect(room.room_status).toBe('Occupied');
  });

  it('frontend tidak bisa menandai lunas: refresh hanya percaya status dari server Midtrans', async () => {
    const { id, c } = await awaitingBooking();
    const { orderId } = (await c.post(`/customer/bookings/${id}/payment`)).body.payment;
    providerStatus.set(orderId, notification(orderId, 'pending', '1000000.00'));
    const res = await c.post(`/customer/bookings/${id}/payment/refresh`, { transaction_status: 'settlement', status: 'Paid' });
    expect(res.status).toBe(200);
    expect(res.body.payment.status).toBe('Unpaid');

    providerStatus.set(orderId, notification(orderId, 'settlement', '1000000.00'));
    const after = await c.post(`/customer/bookings/${id}/payment/refresh`);
    expect(after.body.payment.status).toBe('Paid');
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('Confirmed');
  });

  it('pembayaran untuk booking yang sudah dibatalkan dicatat dan ditandai untuk refund manual', async () => {
    const { id, c } = await awaitingBooking();
    const { orderId, id: paymentId } = (await c.post(`/customer/bookings/${id}/payment`)).body.payment;
    await c.post(`/customer/bookings/${id}/cancel`);
    const res = await webhook(notification(orderId, 'settlement', '1000000.00'));
    expect(res.status).toBe(200);
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('Cancelled');
    const flag = await db.selectFrom('audit_log').select(['action', 'details']).where('target_type', '=', 'payment')
      .where('target_id', '=', paymentId).execute();
    expect(flag.map((f) => f.action)).toContain('payment.late_settlement');
  });

  it('order tak dikenal & payload rusak tidak mengubah apa pun', async () => {
    const unknown = await webhook(notification('RK-TEST-tidak-ada', 'settlement', '1000.00'));
    expect(unknown.body.outcome).toBe('unknown_order');
    expect((await webhook({ halo: 'dunia' })).status).toBe(400);
  });
});

describe('Ulasan', () => {
  it('ulasan hanya setelah sewa selesai, satu per booking; owner membalas sekali; publik melihatnya', async () => {
    const { listingId, roomIds } = await createApprovedListing(owner);
    const cf = await createCustomer();
    const c = new Client(app);
    await c.signIn(cf);

    // Booking yang belum selesai tidak bisa diulas.
    const running = (await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(5), months: 1 })).body.booking.id;
    const early = await c.post('/customer/reviews', { bookingId: running, rating: 5, comment: 'Belum masuk.' });
    expect(early.status).toBe(409);
    expect(early.body.error.message).toMatch(/setelah masa sewa selesai/);

    const done = await createCompletedBooking(cf, roomIds[0]!);
    const list = (await c.get('/customer/bookings')).body.bookings.find((b: { id: string }) => b.id === done);
    expect(list.canReview).toBe(true);
    const created = await c.post('/customer/reviews', { bookingId: done, rating: 4, comment: 'Kamar bersih, pemilik responsif.' });
    expect(created.status).toBe(201);
    expect((await c.post('/customer/reviews', { bookingId: done, rating: 1 })).status).toBe(409);

    // Customer lain tidak bisa mengulas booking orang lain.
    const other = new Client(app);
    await other.signIn(await createCustomer());
    expect((await other.post('/customer/reviews', { bookingId: done, rating: 1 })).status).toBe(409);

    const reviewId = created.body.review.id;
    const strangerOwner = new Client(app);
    await strangerOwner.signIn(await createOwner());
    expect((await strangerOwner.post(`/owner/reviews/${reviewId}/reply`, { text: 'Bukan kos saya.' })).status).toBe(404);
    expect((await ownerClient.post(`/owner/reviews/${reviewId}/reply`, { text: 'Terima kasih sudah menginap!' })).status).toBe(200);
    expect((await ownerClient.post(`/owner/reviews/${reviewId}/reply`, { text: 'Balasan kedua.' })).status).toBe(409);

    const pub = await request(app).get(`/api/v1/listings/${listingId}`);
    expect(pub.body.reviews[0]).toMatchObject({ rating: 4, comment: 'Kamar bersih, pemilik responsif.', ownerReply: { text: 'Terima kasih sudah menginap!' } });
    expect(pub.body.reviews[0].author).toBe('Pelanggan U.');
  });

  it('laporan ulasan ditangani moderator: sembunyikan → hilang dari publik & tercatat audit', async () => {
    const { listingId, roomIds } = await createApprovedListing(owner);
    const cf = await createCustomer();
    const c = new Client(app);
    await c.signIn(cf);
    const done = await createCompletedBooking(cf, roomIds[0]!);
    const reviewId = (await c.post('/customer/reviews', { bookingId: done, rating: 1, comment: 'Hubungi 0812xxxx untuk kos lebih murah.' })).body.review.id;

    expect((await ownerClient.post(`/owner/reviews/${reviewId}/report`, { reason: 'other' })).status).toBe(400);
    expect((await ownerClient.post(`/owner/reviews/${reviewId}/report`, { reason: 'spam', details: 'Promosi nomor lain.' })).status).toBe(201);
    expect((await ownerClient.post(`/owner/reviews/${reviewId}/report`, { reason: 'spam' })).status).toBe(409);

    const mod = new Client(app);
    const moderator = await createAdminFixture('moderator');
    await mod.signIn(moderator);
    const queue = await mod.get('/admin/moderation/reviews/reports');
    const report = queue.body.reports.find((r: { review: { id: string } }) => r.review.id === reviewId);
    expect(report).toBeTruthy();
    expect((await ownerClient.get('/admin/moderation/reviews/reports')).status).toBe(403);

    const resolve = await mod.post(`/admin/moderation/reviews/reports/${report.id}/resolve`, { action: 'hide_review', note: 'Berisi promosi nomor telepon pihak lain.' });
    expect(resolve.status).toBe(200);
    const pub = await request(app).get(`/api/v1/listings/${listingId}`);
    expect(pub.body.reviews.map((r: { id: string }) => r.id)).not.toContain(reviewId);
    expect((await mod.post(`/admin/moderation/reviews/reports/${report.id}/resolve`, { action: 'dismiss', note: 'Mengulang keputusan.' })).status).toBe(409);

    const audit = await db.selectFrom('audit_log').select(['action', 'actor_id']).where('target_type', '=', 'review').where('target_id', '=', reviewId).execute();
    expect(audit).toContainEqual({ action: 'review.hide', actor_id: moderator.id });

    // Owner melihat statusnya; isi ulasan tetap tidak bisa diubah siapa pun.
    const mine = await ownerClient.get('/owner/reviews');
    expect(mine.body.reviews.find((r: { id: string }) => r.id === reviewId).status).toBe('hidden');
    const publish = await mod.post(`/admin/moderation/reviews/${reviewId}/publish`);
    expect(publish.status).toBe(200);
  });
});
