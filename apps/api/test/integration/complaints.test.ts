/**
 * Pengaduan penghuni (M11): penyewa dengan sewa Aktif mengadu, pemilik menindaklanjuti, admin memantau.
 * Riwayat tanggapan append-only; perubahan status mengikuti aturan per peran (dijaga juga oleh trigger database).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { db } from '../../src/db/database.js';
import {
  assertTestDatabase, cleanupFixtures, Client, createAdminFixture, createCustomer, createOwner, makeApp, type Fixture,
} from '../helpers.js';
import { createApprovedListing, dbDate, withoutTriggers } from '../listing-fixtures.js';

const app = makeApp();
let tenant: Client;
let tenantF: Fixture;
let stranger: Client;
let owner: Client;
let otherOwner: Client;
let moderator: Client;
let activeBooking: string;
let pendingBooking: string;

async function insertBooking(cust: Fixture, roomId: string, status: 'Active' | 'Pending', startOffset: number) {
  let id = '';
  await withoutTriggers(async (trx) => {
    const row = await trx.insertInto('booking').values({
      room_id: roomId, cust_id: cust.id, booking_status: status,
      date_initiation: await dbDate(startOffset), rent_duration: 3,
      booking_date: await dbDate(startOffset - 3), total_price: 2_700_000, price_per_month: 900_000,
      end_date: sql<string>`(current_date + ${startOffset}::int + interval '3 months')::date` as never,
    }).returning('booking_id').executeTakeFirstOrThrow();
    id = row.booking_id;
  });
  return id;
}

beforeAll(async () => {
  await assertTestDatabase();
  const ownerF = await createOwner();
  owner = new Client(app);
  await owner.signIn(ownerF);
  otherOwner = new Client(app);
  await otherOwner.signIn(await createOwner());
  const l = await createApprovedListing(ownerF, { price: 900_000, rooms: 2 });

  tenantF = await createCustomer({ label: 'penghuni' });
  tenant = new Client(app);
  await tenant.signIn(tenantF);
  activeBooking = await insertBooking(tenantF, l.roomIds[0]!, 'Active', -20);

  const strangerF = await createCustomer({ label: 'bukan-penghuni' });
  stranger = new Client(app);
  await stranger.signIn(strangerF);
  pendingBooking = await insertBooking(strangerF, l.roomIds[1]!, 'Pending', 10);

  moderator = new Client(app);
  await moderator.signIn(await createAdminFixture('moderator'));
});

afterAll(cleanupFixtures);

const NEW = { category: 'utility', title: 'Air kamar mandi mati', description: 'Sejak kemarin pagi air di kamar mandi tidak mengalir sama sekali.', priority: 'high' };

describe('pengaduan penghuni', () => {
  let id: number;

  it('penghuni dengan sewa Aktif membuat pengaduan; pemilik melihatnya', async () => {
    const res = await tenant.post('/customer/complaints', { bookingId: activeBooking, ...NEW });
    expect(res.status).toBe(201);
    expect(res.body.complaint).toMatchObject({ status: 'Open', category: 'utility', priority: 'high', title: NEW.title });
    id = res.body.complaint.id;

    const list = await owner.get('/owner/complaints');
    expect(list.status).toBe(200);
    expect(list.body.complaints).toContainEqual(expect.objectContaining({ id, status: 'Open', tenant: expect.objectContaining({ name: expect.any(String) }) }));
    expect(list.body.summary.open).toBeGreaterThanOrEqual(1);
  });

  it('tanpa sewa Aktif ditolak; data pengaduan orang lain tidak bocor', async () => {
    expect((await stranger.post('/customer/complaints', { bookingId: pendingBooking, ...NEW })).status).toBe(409);
    expect((await stranger.post('/customer/complaints', { bookingId: activeBooking, ...NEW })).status).toBe(404);
    expect((await stranger.get(`/customer/complaints/${id}`)).status).toBe(404);
    expect((await otherOwner.get(`/owner/complaints/${id}`)).status).toBe(404);
    expect((await otherOwner.get('/owner/complaints')).body.complaints).toEqual([]);
    expect((await tenant.post('/customer/complaints', { bookingId: activeBooking, ...NEW, category: 'bogus' })).status).toBe(400);
  });

  it('pemilik memproses dengan tanggal tindak lanjut; riwayat tercatat dan terlihat penyewa', async () => {
    const follow = await dbDate(2);
    const res = await owner.post(`/owner/complaints/${id}/updates`, { message: 'Teknisi datang lusa pagi.', status: 'InProgress', followUpDate: follow });
    expect(res.status).toBe(201);
    const detail = await tenant.get(`/customer/complaints/${id}`);
    expect(detail.body.complaint).toMatchObject({ status: 'InProgress', followUpDate: follow, followUpOverdue: false });
    expect(detail.body.updates).toEqual([
      expect.objectContaining({ author: 'owner', message: 'Teknisi datang lusa pagi.', statusFrom: 'Open', statusTo: 'InProgress', followUpDate: follow }),
    ]);
  });

  it('tindak lanjut yang lewat tanggal ditandai', async () => {
    await withoutTriggers(async (trx) => {
      await trx.updateTable('complaint').set({ follow_up_date: await dbDate(-1) }).where('complaint_id', '=', id).execute();
    });
    const res = await owner.get(`/owner/complaints/${id}`);
    expect(res.body.complaint.followUpOverdue).toBe(true);
    expect((await owner.get('/owner/complaints')).body.summary.followUpOverdue).toBeGreaterThanOrEqual(1);
  });

  it('aturan status per peran: selesai → dibuka lagi → selesai → ditutup penyewa; setelah ditutup tidak bisa diubah', async () => {
    expect((await tenant.post(`/customer/complaints/${id}/updates`, { status: 'InProgress' })).status).toBe(400);
    expect((await owner.post(`/owner/complaints/${id}/updates`, { status: 'Closed' })).status).toBe(400);
    expect((await tenant.post(`/customer/complaints/${id}/updates`, { status: 'Closed' })).status).toBe(409);

    expect((await owner.post(`/owner/complaints/${id}/updates`, { message: 'Pipa sudah diganti.', status: 'Resolved' })).status).toBe(201);
    const resolved = await db.selectFrom('complaint').select(['complaint_status', 'resolved_at', 'follow_up_date']).where('complaint_id', '=', id).executeTakeFirstOrThrow();
    expect(resolved.complaint_status).toBe('Resolved');
    expect(resolved.resolved_at).not.toBeNull();

    expect((await tenant.post(`/customer/complaints/${id}/updates`, { message: 'Masih menetes.', status: 'Open' })).status).toBe(201);
    expect((await db.selectFrom('complaint').select('resolved_at').where('complaint_id', '=', id).executeTakeFirstOrThrow()).resolved_at).toBeNull();
    expect((await owner.post(`/owner/complaints/${id}/updates`, { status: 'Resolved' })).status).toBe(201);
    expect((await tenant.post(`/customer/complaints/${id}/updates`, { message: 'Sudah beres, terima kasih.', status: 'Closed' })).status).toBe(201);

    const after = await owner.post(`/owner/complaints/${id}/updates`, { message: 'Catatan tambahan' });
    expect(after.status).toBe(409);
    expect(after.body.error.code).toBe('COMPLAINT_CLOSED');

    const history = (await tenant.get(`/customer/complaints/${id}`)).body.updates;
    expect(history.map((u: { statusTo: string | null }) => u.statusTo)).toEqual(['InProgress', 'Resolved', 'Open', 'Resolved', 'Closed']);
  });

  it('pesan kosong tanpa perubahan apa pun ditolak', async () => {
    const c2 = (await tenant.post('/customer/complaints', { bookingId: activeBooking, ...NEW, title: 'Lampu lorong padam' })).body.complaint.id;
    expect((await owner.post(`/owner/complaints/${c2}/updates`, {})).status).toBe(400);
    expect((await tenant.post(`/customer/complaints/${c2}/updates`, { message: 'Tolong segera ya.' })).status).toBe(201);
  });

  it('riwayat tanggapan tidak bisa diubah atau dihapus di database', async () => {
    await expect(sql`update complaint_update set message = 'diubah' where complaint_id = ${id}`.execute(db)).rejects.toThrow();
    await expect(sql`delete from complaint_update where complaint_id = ${id}`.execute(db)).rejects.toThrow();
  });

  it('admin memantau semua pengaduan dan bisa menambah catatan mediasi', async () => {
    const list = await moderator.get('/admin/complaints?status=Closed');
    expect(list.status).toBe(200);
    expect(list.body.complaints).toContainEqual(expect.objectContaining({ id, status: 'Closed', owner: expect.any(Object), listing: expect.any(Object) }));
    expect((await moderator.get(`/admin/complaints/${id}`)).body.updates.length).toBe(5);
    const open = (await moderator.get('/admin/complaints?status=Open')).body.complaints[0];
    expect((await moderator.post(`/admin/complaints/${open.id}/updates`, { message: 'Admin memantau pengaduan ini.' })).status).toBe(201);
    expect((await tenant.get('/admin/complaints')).status).toBe(403);
  });
});
