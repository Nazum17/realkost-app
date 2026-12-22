import { Router } from 'express';
import { sql } from 'kysely';
import { db } from '../../db/database.js';
import { publicListing } from '../listings/listings.repository.js';
import { env } from '../../config/env.js';
import { MAX_UPLOAD_FILES, MAX_UPLOAD_MB } from '../../lib/uploads.js';

// GET /api/v1/meta/config → konfigurasi publik yang dibutuhkan UI (tanpa rahasia apa pun).
export const publicConfig = () => ({
  uploads: { maxFiles: MAX_UPLOAD_FILES, maxMb: MAX_UPLOAD_MB },
  payment: { mode: env.PAYMENT_MODE },
});

export const metaRouter = Router();

// Data meta publik hanya menghitung listing yang tayang (approved, pemilik aktif).

// GET /api/v1/meta/locations → kota beserta kecamatan dan jumlah kos (untuk filter & landing)
metaRouter.get('/locations', async (_req, res) => {
  const rows = await db
    .selectFrom('boardinghouse as bh')
    .where(publicListing)
    .where('bh.city', 'is not', null)
    .select(['bh.city', 'bh.district', sql<number>`count(*)`.as('count')])
    .groupBy(['bh.city', 'bh.district'])
    .orderBy('bh.city')
    .orderBy('bh.district')
    .execute();

  const cities = new Map<string, { name: string; count: number; districts: { name: string; count: number }[] }>();
  for (const r of rows) {
    const city = r.city as string;
    const entry = cities.get(city) ?? { name: city, count: 0, districts: [] };
    entry.count += r.count;
    if (r.district) entry.districts.push({ name: r.district, count: r.count });
    cities.set(city, entry);
  }
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ cities: [...cities.values()] });
});

// GET /api/v1/meta/facilities → fasilitas yang benar-benar dipakai listing tayang (kamar atau umum)
metaRouter.get('/facilities', async (_req, res) => {
  const { rows } = await sql<{ facility_id: string; facility_name: string; facility_type: 'Room' | 'Public' }>`
    select f.facility_id, f.facility_name, f.facility_type
    from facility f
    where exists (
      select 1 from roomfacility rf join room r on r.room_id = rf.room_id join boardinghouse bh on bh.b_house_id = r.b_house_id
      where rf.facility_id = f.facility_id and r.deleted_at is null and ${publicListing})
    or exists (
      select 1 from house_facility hf join boardinghouse bh on bh.b_house_id = hf.b_house_id
      where hf.facility_id = f.facility_id and ${publicListing})
    order by f.facility_type, f.facility_name`.execute(db);
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ facilities: rows.map((f) => ({ id: f.facility_id, name: f.facility_name, type: f.facility_type })) });
});

// GET /api/v1/meta/stats → angka ringkas untuk landing (dihitung langsung dari database)
metaRouter.get('/stats', async (_req, res) => {
  const { rows } = await sql<{ houses: number; availableRooms: number; cities: number }>`
    select count(*)::int as "houses",
           coalesce(sum((select count(*) from room r where r.b_house_id = bh.b_house_id and r.deleted_at is null and r.room_status = 'Available')), 0)::int as "availableRooms",
           count(distinct bh.city)::int as "cities"
    from boardinghouse bh
    where ${publicListing}`.execute(db);
  res.set('Cache-Control', 'public, max-age=60');
  res.json(rows[0]);
});

metaRouter.get('/config', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json(publicConfig());
});
