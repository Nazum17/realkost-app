import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM, withActor } from '../../src/db/actor.js';
import { db } from '../../src/db/database.js';
import { assertTestDatabase, cleanupFixtures, Client, createOwner, type Fixture } from '../helpers.js';
import { createApprovedListing, withoutTriggers } from '../listing-fixtures.js';

let owner: Fixture;
const anon = new Client();

beforeAll(async () => {
  await assertTestDatabase();
  owner = await createOwner();
});
afterAll(cleanupFixtures);

async function sampleListingWithPhoto(credit: string | null, creditUrl: string | null = null) {
  const { listingId } = await createApprovedListing(owner);
  await withActor(SYSTEM, async (trx) => {
    await trx.updateTable('boardinghouse').set({ is_sample: true }).where('b_house_id', '=', listingId).execute();
  });
  await withoutTriggers(async (trx) => {
    await trx.insertInto('roomphoto').values({
      b_house_id: listingId, photo_url: 'https://res.cloudinary.com/uji/image/upload/kamar.jpg', sort_order: 0, credit, credit_url: creditUrl,
    }).execute();
  });
  return listingId;
}

describe('kos contoh & kredit foto', () => {
  it('penanda kos contoh oleh system tidak mengembalikan kos ke antrean verifikasi', async () => {
    const id = await sampleListingWithPhoto(null);
    const row = await db.selectFrom('boardinghouse').select(['listing_status', 'is_sample']).where('b_house_id', '=', id).executeTakeFirstOrThrow();
    expect(row).toEqual({ listing_status: 'approved', is_sample: true });
  });

  it('detail kos menampilkan isSample dan kredit tiap foto', async () => {
    const id = await sampleListingWithPhoto('Foto: Humboldt / Wikimedia Commons, CC BY-SA 4.0');
    const res = await anon.get(`/listings/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.isSample).toBe(true);
    expect(res.body.photos[0].credit).toBe('Foto: Humboldt / Wikimedia Commons, CC BY-SA 4.0');
  });

  it('daftar & bandingkan menandai kos contoh; kos biasa false', async () => {
    const sample = await sampleListingWithPhoto(null);
    const { listingId: plain } = await createApprovedListing(owner);
    const cmp = await anon.get(`/listings/compare?ids=${sample},${plain}`);
    expect(cmp.status).toBe(200);
    expect(cmp.body.items.map((x: { id: string; isSample: boolean }) => [x.id, x.isSample])).toEqual([[sample, true], [plain, false]]);
    const list = await anon.get('/listings?q=Kos%20Uji%20Tayang');
    const found = list.body.items.find((x: { id: string }) => x.id === sample);
    expect(found?.isSample).toBe(true);
  });

  it('detail kos menyertakan tautan sumber foto (creditUrl)', async () => {
    const page = 'https://commons.wikimedia.org/wiki/File:Kamar.jpg';
    const id = await sampleListingWithPhoto('Foto: Humboldt / Wikimedia Commons, CC BY-SA 4.0', page);
    const res = await anon.get(`/listings/${id}`);
    expect(res.body.photos[0].creditUrl).toBe(page);
  });

  it('tautan sumber foto wajib https', async () => {
    await expect(sampleListingWithPhoto('Foto: X', 'javascript:alert(1)')).rejects.toThrow(/roomphoto_credit_url_chk/);
  });

  it('kredit foto dibatasi 200 karakter', async () => {
    await expect(sampleListingWithPhoto('x'.repeat(201))).rejects.toThrow(/roomphoto_credit_len_chk/);
  });
});
