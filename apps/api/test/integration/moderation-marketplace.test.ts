import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../src/db/database.js';
import { assertTestDatabase, cleanupFixtures, Client, createAdminFixture, createOwner, CLEAN_PROFILE, type Fixture } from '../helpers.js';
import { jpeg, LISTING_INPUT } from '../listing-fixtures.js';

let owner: Fixture;
let ownerClient: Client;
let modClient: Client;
let moderator: Fixture;
const anon = new Client();

beforeAll(async () => {
  await assertTestDatabase();
  owner = await createOwner();
  moderator = await createAdminFixture('moderator');
  ownerClient = new Client();
  modClient = new Client();
  await ownerClient.signIn(owner);
  await modClient.signIn(moderator);
});
afterAll(cleanupFixtures);

/** Listing lengkap yang sudah dikirim ke verifikasi. */
async function submittedListing(city = 'Kota Moderasi') {
  const res = await ownerClient.post('/owner/listings', { ...LISTING_INPUT, city, facilityIds: ['014'] });
  const id = res.body.listing.id as string;
  await ownerClient.post(`/owner/listings/${id}/rooms`, { number: '1', maxOccupancy: 1, monthlyPrice: 950_000, facilityIds: ['012'] });
  await ownerClient.upload(`/owner/listings/${id}/photos`, [
    { name: '1.jpg', data: await jpeg() }, { name: '2.jpg', data: await jpeg() }, { name: '3.jpg', data: await jpeg() },
  ]);
  const submit = await ownerClient.post(`/owner/listings/${id}/submit`);
  expect(submit.body.listing.status).toBe('pending_review');
  return id;
}

const publicIds = async (query = '') => {
  const res = await anon.get(`/listings?pageSize=48${query}`);
  expect(res.status).toBe(200);
  return (res.body.items as { id: string }[]).map((i) => i.id);
};

describe('Moderasi listing', () => {
  it('hanya admin yang bisa membuka antrean moderasi', async () => {
    expect((await ownerClient.get('/admin/moderation/listings')).status).toBe(403);
    expect((await anon.get('/admin/moderation/listings')).status).toBe(401);
    expect((await modClient.get('/admin/moderation/listings')).status).toBe(200);
  });

  it('listing yang belum disetujui tidak tampil di marketplace publik & detailnya 404', async () => {
    const id = await submittedListing();
    expect(await publicIds()).not.toContain(id);
    expect((await anon.get(`/listings/${id}`)).status).toBe(404);
    const queue = await modClient.get('/admin/moderation/listings?status=pending_review');
    expect(queue.body.listings.map((l: { id: string }) => l.id)).toContain(id);
  });

  it('tolak wajib alasan jelas; tercatat di audit log; owner melihat catatan', async () => {
    const id = await submittedListing();
    expect((await modClient.post(`/admin/moderation/listings/${id}/reject`, { reason: 'kurang' })).status).toBe(400);
    const res = await modClient.post(`/admin/moderation/listings/${id}/reject`, { reason: 'Foto kamar mandi belum ada, mohon dilengkapi.' });
    expect(res.status).toBe(200);
    const mine = await ownerClient.get(`/owner/listings/${id}`);
    expect(mine.body.listing).toMatchObject({ status: 'rejected', moderationNote: 'Foto kamar mandi belum ada, mohon dilengkapi.' });

    const audit = await db.selectFrom('audit_log').select(['action', 'actor_type', 'actor_id', 'details'])
      .where('target_type', '=', 'listing').where('target_id', '=', id).where('action', '=', 'listing.status_change')
      .orderBy('audit_id').execute();
    expect(audit.at(-1)).toMatchObject({ actor_type: 'admin', actor_id: moderator.id, details: { from: 'pending_review', to: 'rejected' } });

    // Mengulang keputusan pada status yang sudah berubah → 409.
    expect((await modClient.post(`/admin/moderation/listings/${id}/approve`)).status).toBe(409);
    // Owner memperbaiki & mengirim ulang.
    expect((await ownerClient.post(`/owner/listings/${id}/submit`)).body.listing.status).toBe('pending_review');
  });

  it('setujui → tampil di marketplace dengan filter; tangguhkan → hilang lagi', async () => {
    const id = await submittedListing('Kota Filter Uji');
    expect((await modClient.post(`/admin/moderation/listings/${id}/approve`)).status).toBe(200);

    expect(await publicIds('&city=Kota%20Filter%20Uji')).toContain(id);
    expect(await publicIds('&city=Kota%20Filter%20Uji&maxPrice=900000')).not.toContain(id);
    expect(await publicIds('&city=Kota%20Filter%20Uji&minPrice=900000&maxPrice=1000000')).toContain(id);
    expect(await publicIds('&city=Kota%20Filter%20Uji&facilities=014')).toContain(id); // fasilitas umum (Laundry)
    expect(await publicIds('&city=Kota%20Filter%20Uji&facilities=012')).toContain(id); // fasilitas kamar (Kipas)
    expect(await publicIds('&city=Kota%20Filter%20Uji&facilities=001')).not.toContain(id);
    expect(await publicIds('&city=Kota%20Filter%20Uji&type=Putri')).not.toContain(id);

    const detail = await anon.get(`/listings/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.photos).toHaveLength(3);
    expect(detail.body.photos[0].url).toMatch(/^\/uploads\//);
    expect(detail.body.facilities.map((f: { id: string }) => f.id)).toEqual(['014']);
    expect(detail.body.rooms[0]).toMatchObject({ monthlyPrice: 950_000, minRentMonths: 1, isAvailable: true });

    const locations = await anon.get('/meta/locations');
    expect(locations.body.cities.map((c: { name: string }) => c.name)).toContain('Kota Filter Uji');

    expect((await modClient.post(`/admin/moderation/listings/${id}/suspend`, { reason: 'Laporan penipuan sedang diperiksa.' })).status).toBe(200);
    expect(await publicIds('&city=Kota%20Filter%20Uji')).not.toContain(id);
    // Listing ditangguhkan tidak bisa diubah pemilik.
    expect((await ownerClient.patch(`/owner/listings/${id}`, { name: 'Kos Nama Baru' })).status).toBe(409);
    expect((await modClient.post(`/admin/moderation/listings/${id}/reinstate`)).status).toBe(200);
    expect(await publicIds('&city=Kota%20Filter%20Uji')).toContain(id);
  });

  it('foto baru pada listing tayang membuatnya kembali menunggu verifikasi', async () => {
    const id = await submittedListing();
    await modClient.post(`/admin/moderation/listings/${id}/approve`);
    const up = await ownerClient.upload(`/owner/listings/${id}/photos`, [{ name: 'baru.jpg', data: await jpeg() }]);
    expect(up.body.listing.status).toBe('pending_review');
    expect(await publicIds()).not.toContain(id);
  });

  it('moderator tidak bisa mengubah isi listing langsung di database (trigger)', async () => {
    const id = await submittedListing();
    const { withActor } = await import('../../src/db/actor.js');
    await expect(withActor({ type: 'admin', id: moderator.id }, (trx) =>
      trx.updateTable('boardinghouse').set({ place_name: 'Diubah Moderator' }).where('b_house_id', '=', id).execute(),
    )).rejects.toThrow(/Moderator tidak boleh mengubah isi listing/);
  });

  it('audit log bisa dibaca admin, tidak oleh owner', async () => {
    const res = await modClient.get('/admin/moderation/audit?targetType=listing');
    expect(res.status).toBe(200);
    expect(res.body.entries.length).toBeGreaterThan(0);
    expect((await ownerClient.get('/admin/moderation/audit')).status).toBe(403);
  });

  // Hanya relevan untuk data lama dari dump asli; database bersih hasil bootstrap memang tidak memilikinya.
  it.skipIf(CLEAN_PROFILE)('data lama (dump asli) tetap tayang', async () => {
    const ids = await publicIds();
    expect(ids).toEqual(expect.arrayContaining(['001', '002', '003', '004', '005']));
  });
});
