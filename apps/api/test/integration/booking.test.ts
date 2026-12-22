import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actorOf, withActor } from '../../src/db/actor.js';
import { db } from '../../src/db/database.js';
import { advanceBookings } from '../../src/jobs/booking-scheduler.js';
import { assertTestDatabase, cleanupFixtures, Client, createCustomer, createOwner, type Fixture } from '../helpers.js';
import { createApprovedListing, dbDate, withoutTriggers } from '../listing-fixtures.js';

let owner: Fixture;
let ownerClient: Client;
let otherOwnerClient: Client;

beforeAll(async () => {
  await assertTestDatabase();
  owner = await createOwner();
  ownerClient = new Client();
  await ownerClient.signIn(owner);
  otherOwnerClient = new Client();
  await otherOwnerClient.signIn(await createOwner());
});
afterAll(cleanupFixtures);

async function customerClient(opts: { verified?: boolean } = {}) {
  const f = await createCustomer(opts);
  const c = new Client();
  await c.signIn(f);
  return { f, c };
}

describe('Booking — pengajuan customer', () => {
  it('customer mengajukan booking; harga & total dihitung server, bukan klien', async () => {
    const { roomIds } = await createApprovedListing(owner, { price: 1_200_000 });
    const { c } = await customerClient();
    const start = await dbDate(7);
    const sneaky = await c.post('/customer/bookings', { roomId: roomIds[0], startDate: start, months: 2, totalPrice: 1 });
    expect(sneaky.status).toBe(400);
    const res = await c.post('/customer/bookings', { roomId: roomIds[0], startDate: start, months: 2, note: 'Masuk sore hari.' });
    expect(res.status).toBe(201);
    expect(res.body.booking).toMatchObject({ status: 'Pending', months: 2, pricePerMonth: 1_200_000, totalPrice: 2_400_000, startDate: start });
    expect(res.body.booking.events.map((e: { to: string }) => e.to)).toEqual(['Pending']);
    // Pengajuan ganda untuk kamar yang sama ditolak.
    expect((await c.post('/customer/bookings', { roomId: roomIds[0], startDate: start, months: 2 })).status).toBe(409);
  });

  it('tanggal lampau, durasi di bawah minimum, listing belum tayang → ditolak', async () => {
    const { roomIds } = await createApprovedListing(owner, { minRentMonths: 3 });
    const { c } = await customerClient();
    const past = await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(-1), months: 3 });
    expect(past.status).toBe(409);
    expect(past.body.error.message).toMatch(/Tanggal mulai/);
    const short = await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(3), months: 1 });
    expect(short.status).toBe(409);
    expect(short.body.error.message).toMatch(/minimal kamar ini 3 bulan/);

    const draft = await ownerClient.post('/owner/listings', {
      name: 'Kos Draf Uji', address: 'Jl. Draf 1', city: 'Kota Uji', district: 'Kec Uji', type: 'Putra',
    });
    const room = await ownerClient.post(`/owner/listings/${draft.body.listing.id}/rooms`, { number: '1', maxOccupancy: 1, monthlyPrice: 800_000 });
    const notPublic = await c.post('/customer/bookings', { roomId: room.body.roomId, startDate: await dbDate(3), months: 1 });
    expect(notPublic.status).toBe(409);
  });

  it('customer lain tidak bisa melihat atau membatalkan booking orang lain', async () => {
    const { roomIds } = await createApprovedListing(owner);
    const a = await customerClient();
    const b = await customerClient();
    const res = await a.c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(5), months: 1 });
    const id = res.body.booking.id;
    expect((await b.c.get(`/customer/bookings/${id}`)).status).toBe(404);
    expect((await b.c.post(`/customer/bookings/${id}/cancel`)).status).toBe(404);
    expect((await otherOwnerClient.post(`/owner/bookings/${id}/accept`)).status).toBe(404);
    const cancel = await a.c.post(`/customer/bookings/${id}/cancel`, { reason: 'Rencana berubah.' });
    expect(cancel.body.booking).toMatchObject({ status: 'Cancelled', cancelReason: 'Rencana berubah.' });
  });
});

describe('Booking — keputusan pemilik & konsistensi', () => {
  it('terima → menunggu pembayaran dengan batas 24 jam; tolak wajib alasan', async () => {
    const { roomIds } = await createApprovedListing(owner, { rooms: 2 });
    const { c } = await customerClient();
    const b1 = (await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(10), months: 1 })).body.booking.id;
    const b2 = (await c.post('/customer/bookings', { roomId: roomIds[1], startDate: await dbDate(10), months: 1 })).body.booking.id;

    const before = Date.now();
    const accept = await ownerClient.post(`/owner/bookings/${b1}/accept`);
    const after = Date.now();
    expect(accept.status).toBe(200);
    expect(accept.body.booking.status).toBe('AwaitingPayment');
    // Batas bayar = now() database + 24 jam, harus jatuh di dalam jendela request.
    // CLOCK_SKEW: jam PostgreSQL dan jam proses Node bisa berbeda beberapa milidetik.
    const CLOCK_SKEW = 1_000;
    const due = new Date(accept.body.booking.paymentDueAt).getTime();
    expect(due).toBeGreaterThanOrEqual(before + 24 * 3600_000 - CLOCK_SKEW);
    expect(due).toBeLessThanOrEqual(after + 24 * 3600_000 + CLOCK_SKEW);
    expect(accept.body.booking.tenant.name).toBe('Pelanggan Uji');

    expect((await ownerClient.post(`/owner/bookings/${b2}/reject`, {})).status).toBe(400);
    const reject = await ownerClient.post(`/owner/bookings/${b2}/reject`, { reason: 'Kamar sedang direnovasi.' });
    expect(reject.body.booking).toMatchObject({ status: 'Rejected', decisionNote: 'Kamar sedang direnovasi.' });
    expect((await ownerClient.post(`/owner/bookings/${b2}/accept`)).status).toBe(409);

    // Kamar dengan booking yang sudah diterima tidak bisa ditutup pemilik.
    const listing = await db.selectFrom('room').select('b_house_id').where('room_id', '=', roomIds[0]!).executeTakeFirstOrThrow();
    const close = await ownerClient.patch(`/owner/listings/${listing.b_house_id}/rooms/${roomIds[0]}`, { status: 'Unavailable' });
    expect(close.status).toBe(409);
    expect((await ownerClient.delete(`/owner/listings/${listing.b_house_id}/rooms/${roomIds[0]}`)).status).toBe(409);
  });

  it('double-booking dicegah walau dua penerimaan dikirim bersamaan', async () => {
    const { roomIds } = await createApprovedListing(owner);
    const a = await customerClient();
    const b = await customerClient();
    const start = await dbDate(20);
    const ba = (await a.c.post('/customer/bookings', { roomId: roomIds[0], startDate: start, months: 3 })).body.booking.id;
    const bb = (await b.c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(50), months: 2 })).body.booking.id;

    const results = await Promise.all([ownerClient.post(`/owner/bookings/${ba}/accept`), ownerClient.post(`/owner/bookings/${bb}/accept`)]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    const loser = results.find((r) => r.status === 409)!;
    expect(loser.body.error.code).toBe('BOOKING_CONFLICT');

    const locked = await db.selectFrom('booking').select('booking_id').where('room_id', '=', roomIds[0]!)
      .where('booking_status', 'in', ['AwaitingPayment', 'Confirmed', 'Active']).execute();
    expect(locked).toHaveLength(1);
  });

  it('pengajuan baru untuk tanggal yang sudah terkunci langsung ditolak', async () => {
    const { roomIds } = await createApprovedListing(owner);
    const a = await customerClient();
    const id = (await a.c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(15), months: 2 })).body.booking.id;
    await ownerClient.post(`/owner/bookings/${id}/accept`);
    const b = await customerClient();
    const clash = await b.c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(30), months: 1 });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('BOOKING_CONFLICT');
    // Setelah tanggal selesai booking itu, kamar masih bisa diajukan.
    const later = await b.c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(90), months: 1 });
    expect(later.status).toBe(201);
  });

  it('riwayat booking tidak bisa dimanipulasi (data inti, status, event, hapus)', async () => {
    const { roomIds } = await createApprovedListing(owner);
    const { f, c } = await customerClient();
    const id = (await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(4), months: 1 })).body.booking.id;
    const asCustomer = actorOf({ type: 'customer', id: f.id });
    await expect(withActor(asCustomer, (trx) => trx.updateTable('booking').set({ booking_status: 'Confirmed' }).where('booking_id', '=', id).execute()))
      .rejects.toThrow(/tidak diizinkan/);
    await expect(withActor(asCustomer, (trx) => sql`update booking set total_price = 1 where booking_id = ${id}`.execute(trx)))
      .rejects.toThrow(/Data inti booking/);
    await expect(withActor(asCustomer, (trx) => trx.deleteFrom('booking').where('booking_id', '=', id).execute()))
      .rejects.toThrow(/hanya boleh ditambah/);
    await expect(withActor(asCustomer, (trx) => trx.deleteFrom('booking_event').where('booking_id', '=', id).execute()))
      .rejects.toThrow(/hanya boleh ditambah/);
    // Owner pun tidak bisa langsung mengonfirmasi tanpa pembayaran.
    await ownerClient.post(`/owner/bookings/${id}/accept`);
    await expect(withActor({ type: 'system', id: null }, (trx) => trx.updateTable('booking').set({ booking_status: 'Confirmed' }).where('booking_id', '=', id).execute()))
      .rejects.toThrow(/setelah pembayaran lunas/);
  });
});

describe('Booking — penjadwal waktu', () => {
  it('batas bayar lewat → Expired; permintaan yang tak dijawab 48 jam → Expired', async () => {
    const { roomIds } = await createApprovedListing(owner, { rooms: 2 });
    const { c } = await customerClient();
    const awaiting = (await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(10), months: 1 })).body.booking.id;
    const pending = (await c.post('/customer/bookings', { roomId: roomIds[1], startDate: await dbDate(10), months: 1 })).body.booking.id;
    await ownerClient.post(`/owner/bookings/${awaiting}/accept`);

    await withoutTriggers(async (trx) => {
      await trx.updateTable('booking').set({ payment_due_at: new Date(Date.now() - 60_000) } as never).where('booking_id', '=', awaiting).execute();
      await sql`update booking set created_at = now() - interval '49 hours' where booking_id = ${pending}`.execute(trx);
    });
    const r = await advanceBookings();
    expect(r.expired_payments).toBeGreaterThanOrEqual(1);
    expect(r.expired_requests).toBeGreaterThanOrEqual(1);
    expect((await c.get(`/customer/bookings/${awaiting}`)).body.booking.status).toBe('Expired');
    expect((await c.get(`/customer/bookings/${pending}`)).body.booking.status).toBe('Expired');
  });

  it('daftar booking pemilik bisa disaring dengan status baru', async () => {
    const res = await ownerClient.get('/owner/bookings?status=Expired');
    expect(res.status).toBe(200);
    expect(res.body.bookings.every((b: { status: string }) => b.status === 'Expired')).toBe(true);
    expect((await ownerClient.get('/owner/bookings?status=Ngawur')).status).toBe(400);
  });
});
