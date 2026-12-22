import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM, withActor, type Actor } from '../../src/db/actor.js';
import { db } from '../../src/db/database.js';
import { assertTestDatabase, cleanupFixtures, Client, createAdminFixture, createOwner, type Fixture } from '../helpers.js';
import { createApprovedListing, LISTING_INPUT, withoutTriggers } from '../listing-fixtures.js';

let owner: Fixture;
const ownerClient = new Client();
const modClient = new Client();
const anon = new Client();

beforeAll(async () => {
  await assertTestDatabase();
  owner = await createOwner();
  await ownerClient.signIn(owner);
  await modClient.signIn(await createAdminFixture('moderator'));
});
afterAll(cleanupFixtures);

const statusOf = async (id: string) =>
  (await db.selectFrom('boardinghouse').select('listing_status').where('b_house_id', '=', id).executeTakeFirstOrThrow()).listing_status;

const setCoords = (actor: Actor, id: string, lat: number | null, lng: number | null, address?: string) =>
  withActor(actor, async (trx) => {
    await sql`update boardinghouse set latitude = ${lat}, longitude = ${lng}
      ${address ? sql`, address = ${address}` : sql``} where b_house_id = ${id}`.execute(trx);
  });

describe('migrasi 0009', () => {
  it('menolak lintang tanpa bujur', async () => {
    const { listingId } = await createApprovedListing(owner);
    await expect(setCoords(SYSTEM, listingId, -6.9, null)).rejects.toThrow(/boardinghouse_coords_pair_chk/);
  });

  it('menolak lintang di luar −90..90', async () => {
    const { listingId } = await createApprovedListing(owner);
    await expect(setCoords(SYSTEM, listingId, 91, 107)).rejects.toThrow(/boardinghouse_coords_range_chk/);
  });

  it('pemilik mengubah koordinat listing tayang → pending_review', async () => {
    const { listingId } = await createApprovedListing(owner);
    await setCoords({ type: 'owner', id: owner.id }, listingId, -6.8868, 107.6135);
    expect(await statusOf(listingId)).toBe('pending_review');
  });

  it('system mengubah hanya koordinat → tetap approved', async () => {
    const { listingId } = await createApprovedListing(owner);
    await setCoords(SYSTEM, listingId, -6.8868, 107.6135);
    expect(await statusOf(listingId)).toBe('approved');
  });

  it('system mengubah koordinat dan alamat → pending_review', async () => {
    const { listingId } = await createApprovedListing(owner);
    await setCoords(SYSTEM, listingId, -6.8868, 107.6135, 'Jl. Pindah No. 2');
    expect(await statusOf(listingId)).toBe('pending_review');
  });
});

describe('lokasi oleh pemilik', () => {
  const DAGO = { lat: -6.8868, lng: 107.6135 };
  const create = (location?: unknown) => ownerClient.post('/owner/listings', { ...LISTING_INPUT, ...(location !== undefined && { location }) });

  it('menyimpan dan mengembalikan titik', async () => {
    const res = await create(DAGO);
    expect(res.status).toBe(201);
    expect(res.body.listing.location).toEqual(DAGO);
  });

  it('menolak titik di luar Indonesia', async () => {
    expect((await create({ lat: 48.85, lng: 2.35 })).status).toBe(400);
  });

  it('menolak lat tanpa lng', async () => {
    expect((await create({ lat: -6.9 })).status).toBe(400);
  });

  it('PATCH location: null menghapus titik', async () => {
    const id = (await create(DAGO)).body.listing.id as string;
    const res = await ownerClient.patch(`/owner/listings/${id}`, { location: null });
    expect(res.status).toBe(200);
    expect(res.body.listing.location).toBeNull();
  });

  it('PATCH tanpa field location tidak mengubah titik', async () => {
    const id = (await create(DAGO)).body.listing.id as string;
    const res = await ownerClient.patch(`/owner/listings/${id}`, { name: 'Kos Uji Ganti Nama' });
    expect(res.body.listing.location).toEqual(DAGO);
  });

  it('listing tanpa titik → location null', async () => {
    expect((await create()).body.listing.location).toBeNull();
  });

  it('moderator melihat titik di detail moderasi', async () => {
    const id = (await create(DAGO)).body.listing.id as string;
    const res = await modClient.get(`/admin/moderation/listings/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.listing.location).toEqual(DAGO);
  });
});

describe('pencarian terdekat', () => {
  const CITY = 'Kota Jarak';
  const ids: Record<'A' | 'B' | 'C', string> = { A: '', B: '', C: '' };
  const NEAR = '-6.901,107.601';
  const search = (q: string, near?: string) => {
    const r = anon.get(`/listings?city=${encodeURIComponent(CITY)}&pageSize=48${q}`);
    return near ? r.set('X-RealKost-Near', near) : r;
  };

  beforeAll(async () => {
    const coords = { A: [-6.9, 107.6], B: [-6.95, 107.65], C: [null, null] } as const;
    for (const k of ['A', 'B', 'C'] as const) {
      ids[k] = (await createApprovedListing(owner)).listingId;
      const [lat, lng] = coords[k];
      await withoutTriggers(async (trx) => {
        await sql`update boardinghouse set city = ${CITY}, latitude = ${lat}, longitude = ${lng} where b_house_id = ${ids[k]}`.execute(trx);
      });
    }
  });

  it('mengurutkan dari yang terdekat, tanpa koordinat di akhir', async () => {
    const res = await search('&sort=distance', NEAR);
    expect(res.status).toBe(200);
    const items = res.body.items as { id: string; distanceKm: number | null }[];
    expect(items.map((i) => i.id)).toEqual([ids.A, ids.B, ids.C]);
    expect(items[0]!.distanceKm).toBe(0.2);
    expect(items[2]!.distanceKm).toBeNull();
  });

  it('tanpa header, distanceKm null', async () => {
    const res = await search('');
    expect((res.body.items as { distanceKm: number | null }[]).every((i) => i.distanceKm === null)).toBe(true);
  });

  it('sort=distance tanpa header → 400 NEAR_REQUIRED', async () => {
    const res = await search('&sort=distance');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NEAR_REQUIRED');
  });

  it('header rusak → 400', async () => {
    expect((await search('&sort=distance', 'abc')).status).toBe(400);
    expect((await search('&sort=distance', '95,10')).status).toBe(400);
  });

  it('posisi jauh di luar Indonesia tetap dihitung', async () => {
    const res = await search('&sort=distance', '48.85,2.35');
    expect(res.status).toBe(200);
    expect(res.body.items[0].distanceKm).toBeGreaterThan(10000);
  });

  it('pagination stabil', async () => {
    const pages: string[] = [];
    for (const page of [1, 2, 3]) {
      const r = await anon.get(`/listings?city=${encodeURIComponent(CITY)}&sort=distance&pageSize=1&page=${page}`).set('X-RealKost-Near', NEAR);
      pages.push(...(r.body.items as { id: string }[]).map((i) => i.id));
    }
    expect(pages).toEqual([ids.A, ids.B, ids.C]);
  });

  it('respons memuat Vary dan no-store', async () => {
    const res = await search('', NEAR);
    expect(res.headers.vary).toContain('X-RealKost-Near');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('detail memuat location', async () => {
    const a = await anon.get(`/listings/${ids.A}`);
    expect(a.body.location).toEqual({ lat: -6.9, lng: 107.6 });
    expect((await anon.get(`/listings/${ids.C}`)).body.location).toBeNull();
  });
});

describe('bandingkan', () => {
  it('mengembalikan kos sesuai urutan ids', async () => {
    const a = (await createApprovedListing(owner)).listingId;
    const b = (await createApprovedListing(owner)).listingId;
    const res = await anon.get(`/listings/compare?ids=${b},${a}`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([b, a]);
    expect(res.body.missingIds).toEqual([]);
    expect(res.body.items[0]).toMatchObject({ availableRooms: 1, totalRooms: 1, location: null, houseFacilities: [], roomFacilities: [] });
  });

  it('id tidak tayang masuk missingIds', async () => {
    const a = (await createApprovedListing(owner)).listingId;
    const draft = (await ownerClient.post('/owner/listings', LISTING_INPUT)).body.listing.id as string;
    const res = await anon.get(`/listings/compare?ids=${a},${draft},999999`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([a]);
    expect(res.body.missingIds).toEqual([draft, '999999']);
  });

  it('lebih dari 3 id → 400', async () => {
    expect((await anon.get('/listings/compare?ids=1,2,3,4')).status).toBe(400);
  });

  it('ids kosong → 400', async () => {
    expect((await anon.get('/listings/compare?ids=')).status).toBe(400);
    expect((await anon.get('/listings/compare')).status).toBe(400);
  });

  it('GET /listings/compare tidak tertangkap route /:id', async () => {
    const a = (await createApprovedListing(owner)).listingId;
    expect((await anon.get(`/listings/compare?ids=${a}`)).status).toBe(200);
  });
});

describe('pencarian: titik peta & lama sewa', () => {
  it('hasil pencarian membawa titik lokasi untuk peta', async () => {
    const { listingId } = await createApprovedListing(owner);
    await setCoords(SYSTEM, listingId, -6.8868, 107.6135);
    const res = await anon.get('/listings?city=Kota%20Uji&pageSize=48');
    const item = res.body.items.find((i: { id: string }) => i.id === listingId);
    expect(item.location).toEqual({ lat: -6.8868, lng: 107.6135 });
  });

  it('months=N hanya menampilkan kos yang punya kamar dengan minimal sewa ≤ N', async () => {
    const short = (await createApprovedListing(owner, { minRentMonths: 1 })).listingId;
    const long = (await createApprovedListing(owner, { minRentMonths: 6 })).listingId;
    const ids = async (q: string) => (await anon.get(`/listings?city=Kota%20Uji&pageSize=48${q}`)).body.items.map((i: { id: string }) => i.id);
    const three = await ids('&months=3');
    expect(three).toContain(short);
    expect(three).not.toContain(long);
    expect(await ids('&months=12')).toEqual(expect.arrayContaining([short, long]));
    expect((await anon.get('/listings?months=0')).status).toBe(400);
  });
});
