/**
 * 0015 — status hunian kamar dari booking, statistik per tipe kamar, arsip listing yang aman,
 * label relasi di chat, dan audit sebelum/sesudah.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../src/db/database.js';
import { assertTestDatabase, cleanupFixtures, Client, createAdminFixture, createCustomer, createOwner, makeApp, type Fixture } from '../helpers.js';
import { createApprovedListing, dbDate, withoutTriggers } from '../listing-fixtures.js';

const app = makeApp();
let owner: Fixture;
let ownerClient: Client;

beforeAll(async () => {
  await assertTestDatabase();
  owner = await createOwner();
  ownerClient = new Client(app);
  await ownerClient.signIn(owner);
});
afterAll(async () => {
  await cleanupFixtures();
});

/** Booking dalam status tertentu (kondisi waktu tidak bisa dibuat lewat aplikasi). */
async function booking(customer: Fixture, roomId: string, status: string, startOffset: number, months = 3) {
  let id = '';
  await withoutTriggers(async (trx) => {
    const start = await dbDate(startOffset);
    const row = await trx.insertInto('booking').values({
      room_id: roomId, cust_id: customer.id, booking_status: status as never,
      date_initiation: start, rent_duration: months, booking_date: await dbDate(Math.min(startOffset, 0) - 3),
      total_price: 1_250_000 * months, price_per_month: 1_250_000,
      end_date: sql<string>`(${start}::date + ${months} * interval '1 month')::date` as never,
      ...(status === 'AwaitingPayment' && { payment_due_at: sql`now() + interval '1 day'` as never }),
      ...(status === 'Rejected' && { decision_note: 'Kamar sudah penuh untuk tanggal itu.' }),
    }).returning('booking_id').executeTakeFirstOrThrow();
    id = row.booking_id;
    if (status === 'Active') await trx.updateTable('room').set({ room_status: 'Occupied' }).where('room_id', '=', roomId).execute();
  });
  return id;
}

describe('status hunian kamar', () => {
  it('pending ≠ terisi; diterima belum masuk = dipesan (dengan tanggal); Active = terisi', async () => {
    const { listingId, roomIds } = await createApprovedListing(owner, { rooms: 4 });
    const [rPending, rReserved, rActive, rFree] = roomIds as [string, string, string, string];
    await booking(await createCustomer(), rPending, 'Pending', 5);
    const reservedId = await booking(await createCustomer(), rReserved, 'Confirmed', 10, 6);
    await booking(await createCustomer(), rActive, 'Active', -30, 6);

    const mine = (await ownerClient.get(`/owner/listings/${listingId}`)).body.listing;
    const occ = Object.fromEntries(mine.rooms.map((r: { id: string; occupancy: unknown }) => [r.id, r.occupancy]));
    expect(occ[rPending]).toMatchObject({ state: 'available', pendingRequests: 1 });
    expect(occ[rReserved]).toMatchObject({ state: 'reserved', bookingId: reservedId, bookingStatus: 'Confirmed', start: await dbDate(10) });
    expect(occ[rReserved].end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(occ[rActive]).toMatchObject({ state: 'occupied', bookingStatus: 'Active', tenantName: 'Pelanggan Uji' });
    expect(occ[rFree]).toMatchObject({ state: 'available', pendingRequests: 0 });

    // Publik: status & tanggal, tanpa identitas penyewa.
    const pub = (await new Client(app).get(`/listings/${listingId}`)).body;
    const pubRoom = pub.rooms.find((r: { id: string }) => r.id === rActive);
    expect(pubRoom.occupancy.state).toBe('occupied');
    expect(JSON.stringify(pub)).not.toContain('Pelanggan Uji');

    const list = (await ownerClient.get('/owner/listings')).body.listings.find((l: { id: string }) => l.id === listingId);
    expect(list.occupancy).toEqual({ total: 4, available: 2, reserved: 1, occupied: 1, maintenance: 0 });
  });

  it('statistik per tipe kamar dari database', async () => {
    const { listingId, roomIds } = await createApprovedListing(owner, { rooms: 3 });
    await db.updateTable('room').set({ room_type: 'Kamar AC' }).where('room_id', 'in', roomIds.slice(0, 2)).execute();
    await db.updateTable('room').set({ room_type: 'Kamar Non-AC' }).where('room_id', '=', roomIds[2]!).execute();
    await booking(await createCustomer(), roomIds[0]!, 'Active', -10);
    const list = (await ownerClient.get('/owner/listings')).body.listings.find((l: { id: string }) => l.id === listingId);
    const byType = Object.fromEntries(list.roomTypes.map((t: { type: string }) => [t.type, t]));
    expect(byType['Kamar AC']).toMatchObject({ total: 2, occupied: 1, available: 1 });
    expect(byType['Kamar Non-AC']).toMatchObject({ total: 1, occupied: 0, available: 1 });
  });

  it('pemilik mengisi tipe kamar lewat API', async () => {
    const { listingId, roomIds } = await createApprovedListing(owner);
    const res = await ownerClient.patch(`/owner/listings/${listingId}/rooms/${roomIds[0]}`, { type: 'Kamar AC' });
    expect(res.status).toBe(200);
    expect(res.body.listing.rooms[0].type).toBe('Kamar AC');
  });
});

describe('arsip listing', () => {
  it('pending ditolak, belum bayar dibatalkan, penghuni tetap; penyewa diberi tahu; hilang dari marketplace', async () => {
    const { listingId, roomIds } = await createApprovedListing(owner, { rooms: 4 });
    const pendingCust = await createCustomer();
    const awaitingCust = await createCustomer();
    const activeCust = await createCustomer();
    const pendingId = await booking(pendingCust, roomIds[0]!, 'Pending', 5);
    const awaitingId = await booking(awaitingCust, roomIds[1]!, 'AwaitingPayment', 7);
    const activeId = await booking(activeCust, roomIds[2]!, 'Active', -20);

    const impact = await ownerClient.get(`/owner/listings/${listingId}/archive-impact`);
    expect(impact.body.impact).toEqual({ pending: 1, awaitingPayment: 1, confirmed: 0, active: 1 });

    const res = await ownerClient.post(`/owner/listings/${listingId}/archive`, { reason: 'Renovasi total' });
    expect(res.status).toBe(200);
    expect(res.body.notified).toBe(3);
    expect(res.body.listing.archivedAt).toBeTruthy();

    const statuses = await db.selectFrom('booking').select(['booking_id', 'booking_status'])
      .where('booking_id', 'in', [pendingId, awaitingId, activeId]).execute();
    const st = Object.fromEntries(statuses.map((b) => [b.booking_id, b.booking_status]));
    expect(st).toEqual({ [pendingId]: 'Rejected', [awaitingId]: 'Cancelled', [activeId]: 'Active' });

    // Penghuni menerima pesan otomatis dan relasinya "resident".
    const tenant = new Client(app);
    await tenant.signIn(activeCust);
    const conv = (await tenant.get('/customer/conversations')).body.conversations.find((c: { listing: { id: string } }) => c.listing.id === listingId);
    expect(conv.relation).toBe('resident');
    expect(conv.lastMessage.body).toContain('tetap berjalan');

    // Hilang dari marketplace, tidak bisa dipesan, tidak bisa memulai chat baru.
    expect((await new Client(app).get(`/listings/${listingId}`)).status).toBe(404);
    const newbie = new Client(app);
    await newbie.signIn(await createCustomer());
    const start = await dbDate(3);
    expect((await newbie.post('/customer/bookings', { roomId: roomIds[3], startDate: start, months: 1 })).status).toBeGreaterThanOrEqual(400);
    expect((await newbie.post('/customer/conversations', { listingId })).status).toBe(404);

    // Riwayat tetap: tagihan & pengaduan penghuni masih bisa diakses.
    expect((await tenant.get(`/customer/bookings/${activeId}`)).status).toBe(200);

    const audit = await db.selectFrom('audit_log').select(['action', 'details']).where('target_type', '=', 'listing')
      .where('target_id', '=', listingId).where('action', '=', 'listing.archive').executeTakeFirst();
    expect(audit?.details).toMatchObject({ note: 'Renovasi total', changes: { archived: { from: false, to: true } } });

    expect((await ownerClient.post(`/owner/listings/${listingId}/archive`, {})).status).toBe(409);
    expect((await ownerClient.post(`/owner/listings/${listingId}/restore`)).status).toBe(200);
  });

  it('hapus ditolak bila ada riwayat pesanan; boleh untuk listing tanpa riwayat', async () => {
    const { listingId, roomIds } = await createApprovedListing(owner);
    await booking(await createCustomer(), roomIds[0]!, 'Rejected', 5);
    expect((await ownerClient.delete(`/owner/listings/${listingId}`)).body.error.code).toBe('HAS_HISTORY');
    const clean = await createApprovedListing(owner);
    expect((await ownerClient.delete(`/owner/listings/${clean.listingId}`)).status).toBe(204);
  });
});

describe('chat & audit', () => {
  it('calon penyewa berlabel prospect', async () => {
    const { listingId } = await createApprovedListing(owner);
    const c = new Client(app);
    await c.signIn(await createCustomer());
    await c.post('/customer/conversations', { listingId });
    const row = (await ownerClient.get('/owner/conversations')).body.conversations.find((x: { listing: { id: string } }) => x.listing.id === listingId);
    expect(row.relation).toBe('prospect');
  });

  it('perubahan harga kamar & komisi tercatat dengan nilai sebelum/sesudah, tanpa password', async () => {
    const { listingId, roomIds } = await createApprovedListing(owner, { price: 1_000_000 });
    await ownerClient.patch(`/owner/listings/${listingId}/rooms/${roomIds[0]}`, { monthlyPrice: 1_100_000 });
    const room = await db.selectFrom('audit_log').select(['details', 'actor_type', 'actor_id']).where('action', '=', 'room.update')
      .where('target_id', '=', roomIds[0]!).orderBy('audit_id', 'desc').executeTakeFirstOrThrow();
    expect(room).toMatchObject({ actor_type: 'owner', actor_id: owner.id, details: { changes: { monthly_price: { from: 1000000, to: 1100000 } } } });

    const admin = new Client(app);
    await admin.signIn(await createAdminFixture('super_admin'));
    const before = (await admin.get('/admin/settings/commission')).body.rate;
    try {
      const put = await admin.put('/admin/settings/commission', { rate: 7 });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      const audit = await admin.get('/admin/moderation/audit?targetType=platform_setting');
      expect(audit.status, JSON.stringify(audit.body)).toBe(200);
      const entry = audit.body.entries[0];
      expect(entry.details.changes.commission_rate_percent).toEqual({ from: before, to: 7 });
    } finally {
      await admin.put('/admin/settings/commission', { rate: before });
    }

    const leaked = await db.selectFrom('audit_log').select('audit_id')
      .where(sql<boolean>`details::text ~* '(password|token|secret|\\$argon|\\$2[aby]\\$)'`).limit(1).executeTakeFirst();
    expect(leaked).toBeUndefined();
  });
});
