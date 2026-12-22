import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM, withActor } from '../../src/db/actor.js';
import { db } from '../../src/db/database.js';
import { UPLOAD_ROOT } from '../../src/lib/uploads.js';
import { assertTestDatabase, cleanupFixtures, Client, createCustomer, createOwner, type Fixture } from '../helpers.js';
import { jpeg, LISTING_INPUT } from '../listing-fixtures.js';

let owner: Fixture;
let otherOwner: Fixture;
let ownerClient: Client;
let otherClient: Client;

beforeAll(async () => {
  await assertTestDatabase();
  owner = await createOwner();
  otherOwner = await createOwner();
  ownerClient = new Client();
  otherClient = new Client();
  await ownerClient.signIn(owner);
  await otherClient.signIn(otherOwner);
});
afterAll(cleanupFixtures);

async function newListing(body: Record<string, unknown> = {}) {
  const res = await ownerClient.post('/owner/listings', { ...LISTING_INPUT, ...body });
  expect(res.status).toBe(201);
  return res.body.listing as { id: string; status: string };
}

const fileOf = (url: string) => path.join(UPLOAD_ROOT, url.replace(/^\/uploads\//, ''));

describe('Property management — listing', () => {
  it('owner membuat listing baru sebagai draf; status dari klien ditolak', async () => {
    const listing = await newListing();
    expect(listing.status).toBe('draft');
    const sneaky = await ownerClient.post('/owner/listings', { ...LISTING_INPUT, status: 'approved' });
    expect(sneaky.status).toBe(400);
    const audit = await db.selectFrom('audit_log').select(['action', 'actor_type', 'actor_id'])
      .where('target_type', '=', 'listing').where('target_id', '=', listing.id).execute();
    expect(audit).toContainEqual({ action: 'listing.create', actor_type: 'owner', actor_id: owner.id });
  });

  it('validasi input listing (nama, tipe, panjang teks)', async () => {
    const res = await ownerClient.post('/owner/listings', { ...LISTING_INPUT, name: 'ab', type: 'Bebas' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('owner lain dan customer tidak bisa membaca/mengubah listing (404/403)', async () => {
    const listing = await newListing();
    expect((await otherClient.get(`/owner/listings/${listing.id}`)).status).toBe(404);
    expect((await otherClient.patch(`/owner/listings/${listing.id}`, { name: 'Diambil Alih' })).status).toBe(404);
    expect((await otherClient.delete(`/owner/listings/${listing.id}`)).status).toBe(404);
    const list = await otherClient.get('/owner/listings');
    expect(list.body.listings.map((l: { id: string }) => l.id)).not.toContain(listing.id);

    const cust = new Client();
    await cust.signIn(await createCustomer());
    expect((await cust.get('/owner/listings')).status).toBe(403);
    expect((await new Client().get('/owner/listings')).status).toBe(401);
  });

  it('fasilitas umum harus bertipe Public; fasilitas kamar harus bertipe Room', async () => {
    const listing = await newListing();
    const wrong = await ownerClient.patch(`/owner/listings/${listing.id}`, { facilityIds: ['001'] }); // AC = Room
    expect(wrong.status).toBe(400);
    const ok = await ownerClient.patch(`/owner/listings/${listing.id}`, { facilityIds: ['002', '008'] });
    expect(ok.status).toBe(200);
    expect(ok.body.listing.facilityIds.sort()).toEqual(['002', '008']);
    // PATCH tanpa facilityIds tidak menghapus fasilitas.
    const rename = await ownerClient.patch(`/owner/listings/${listing.id}`, { name: 'Kos Uji Ganti Nama' });
    expect(rename.body.listing.facilityIds.sort()).toEqual(['002', '008']);
  });

  it('kirim ke verifikasi ditolak bila belum lengkap, lalu berhasil setelah kamar & foto ada', async () => {
    const listing = await newListing();
    const early = await ownerClient.post(`/owner/listings/${listing.id}/submit`);
    expect(early.status).toBe(422);
    expect(early.body.error.details.missing.length).toBeGreaterThan(0);

    const room = await ownerClient.post(`/owner/listings/${listing.id}/rooms`, {
      number: 'A1', maxOccupancy: 1, monthlyPrice: 1_100_000, facilityIds: ['001', '003'],
    });
    expect(room.status).toBe(201);
    const up = await ownerClient.upload(`/owner/listings/${listing.id}/photos`, [
      { name: 'a.jpg', data: await jpeg() }, { name: 'b.jpg', data: await jpeg(1000, 800) }, { name: 'c.jpg', data: await jpeg(900, 1200) },
    ]);
    expect(up.status).toBe(201);
    const submit = await ownerClient.post(`/owner/listings/${listing.id}/submit`);
    expect(submit.status).toBe(200);
    expect(submit.body.listing.status).toBe('pending_review');

    const withdraw = await ownerClient.post(`/owner/listings/${listing.id}/withdraw`);
    expect(withdraw.body.listing.status).toBe('draft');
  });

  it('listing yang sudah tayang kembali ke verifikasi bila isinya diubah', async () => {
    const listing = await newListing();
    await withActor(SYSTEM, async (trx) => {
      await trx.updateTable('boardinghouse').set({ listing_status: 'pending_review' }).where('b_house_id', '=', listing.id).execute();
      await trx.updateTable('boardinghouse').set({ listing_status: 'approved' }).where('b_house_id', '=', listing.id).execute();
    });
    const res = await ownerClient.patch(`/owner/listings/${listing.id}`, { description: `${LISTING_INPUT.description} Diperbarui.` });
    expect(res.body.listing.status).toBe('pending_review');
  });

  it('owner tidak bisa menghapus listing orang lain; hapus sendiri = soft delete', async () => {
    const listing = await newListing();
    expect((await ownerClient.delete(`/owner/listings/${listing.id}`)).status).toBe(204);
    expect((await ownerClient.get(`/owner/listings/${listing.id}`)).status).toBe(404);
    const row = await db.selectFrom('boardinghouse').select('deleted_at').where('b_house_id', '=', listing.id).executeTakeFirstOrThrow();
    expect(row.deleted_at).not.toBeNull();
  });
});

describe('Property management — foto', () => {
  it('foto di-encode ulang ke WebP, metadata EXIF dibuang, thumbnail dibuat', async () => {
    const listing = await newListing();
    const res = await ownerClient.upload(`/owner/listings/${listing.id}/photos`, [{ name: 'besar.jpg', data: await jpeg(3000, 2000) }]);
    expect(res.status).toBe(201);
    const photo = res.body.listing.photos[0];
    expect(photo.url).toMatch(/^\/uploads\/listings\/\d+\/[0-9a-f-]{36}\.webp$/);
    expect(photo.width).toBe(1600);
    const main = await sharp(fileOf(photo.url)).metadata();
    expect(main.format).toBe('webp');
    expect(main.exif).toBeUndefined();
    const thumb = await sharp(fileOf(photo.thumbUrl)).metadata();
    expect([thumb.width, thumb.height]).toEqual([480, 360]);

    // Disajikan dengan tipe yang benar & nosniff.
    const served = await ownerClient.agent.get(photo.url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/webp');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
  });

  it('file bukan gambar (walau MIME image/jpeg) dan gambar terlalu kecil ditolak', async () => {
    const listing = await newListing();
    const fake = await ownerClient.upload(`/owner/listings/${listing.id}/photos`, [{ name: 'x.jpg', data: Buffer.from('<?php echo 1; ?>') }]);
    expect(fake.status).toBe(400);
    const tiny = await ownerClient.upload(`/owner/listings/${listing.id}/photos`, [{ name: 'k.jpg', data: await jpeg(200, 150) }]);
    expect(tiny.status).toBe(400);
    const pdf = await ownerClient.upload(`/owner/listings/${listing.id}/photos`, [{ name: 'a.pdf', data: Buffer.from('%PDF-1.4'), type: 'application/pdf' }]);
    expect(pdf.status).toBe(400);
    const photos = await db.selectFrom('roomphoto').select('photo_id').where('b_house_id', '=', listing.id).execute();
    expect(photos).toHaveLength(0);
  });

  it('urutkan & hapus foto; file ikut terhapus; owner lain tidak bisa', async () => {
    const listing = await newListing();
    const up = await ownerClient.upload(`/owner/listings/${listing.id}/photos`, [
      { name: '1.jpg', data: await jpeg() }, { name: '2.jpg', data: await jpeg(1300, 900, { r: 47, g: 125, b: 91 }) },
    ]);
    const [p1, p2] = up.body.listing.photos as { id: number; url: string; thumbUrl: string }[];
    const order = await ownerClient.put(`/owner/listings/${listing.id}/photos/order`, { photoIds: [p2!.id, p1!.id] });
    expect(order.status).toBe(200);
    expect(order.body.listing.photos[0].id).toBe(p2!.id);
    expect((await ownerClient.put(`/owner/listings/${listing.id}/photos/order`, { photoIds: [p1!.id] })).status).toBe(400);

    expect((await otherClient.delete(`/owner/listings/${listing.id}/photos/${p1!.id}`)).status).toBe(404);
    expect(existsSync(fileOf(p1!.url))).toBe(true);
    const del = await ownerClient.delete(`/owner/listings/${listing.id}/photos/${p1!.id}`);
    expect(del.status).toBe(200);
    expect(existsSync(fileOf(p1!.url))).toBe(false);
    expect(existsSync(fileOf(p1!.thumbUrl))).toBe(false);
  });
});

describe('Room management', () => {
  it('CRUD kamar dengan harga, kapasitas, durasi minimum, fasilitas', async () => {
    const listing = await newListing();
    const created = await ownerClient.post(`/owner/listings/${listing.id}/rooms`, {
      number: 'B2', floor: 2, size: '3x4 m', maxOccupancy: 2, monthlyPrice: 1_500_000, minRentMonths: 3, facilityIds: ['001', '005'],
    });
    expect(created.status).toBe(201);
    const room = created.body.listing.rooms.find((r: { id: string }) => r.id === created.body.roomId);
    expect(room).toMatchObject({ number: 'B2', maxOccupancy: 2, monthlyPrice: 1_500_000, minRentMonths: 3, status: 'Available' });
    expect(room.facilityIds).toEqual(['001', '005']);

    const dup = await ownerClient.post(`/owner/listings/${listing.id}/rooms`, { number: 'b2', maxOccupancy: 1, monthlyPrice: 900_000 });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ROOM_NUMBER_TAKEN');

    const publicFacility = await ownerClient.patch(`/owner/listings/${listing.id}/rooms/${room.id}`, { facilityIds: ['002'] });
    expect(publicFacility.status).toBe(400);

    const upd = await ownerClient.patch(`/owner/listings/${listing.id}/rooms/${room.id}`, { monthlyPrice: 1_650_000, status: 'Unavailable' });
    expect(upd.status).toBe(200);
    expect(upd.body.listing.rooms[0]).toMatchObject({ monthlyPrice: 1_650_000, status: 'Unavailable', facilityIds: ['001', '005'] });

    const badPrice = await ownerClient.patch(`/owner/listings/${listing.id}/rooms/${room.id}`, { monthlyPrice: 10 });
    expect(badPrice.status).toBe(400);
    expect((await otherClient.patch(`/owner/listings/${listing.id}/rooms/${room.id}`, { monthlyPrice: 900_000 })).status).toBe(404);

    const del = await ownerClient.delete(`/owner/listings/${listing.id}/rooms/${room.id}`);
    expect(del.status).toBe(200);
    expect(del.body.listing.rooms).toHaveLength(0);
  });
});
