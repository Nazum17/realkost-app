/**
 * Query listing milik pemilik. Setiap fungsi menerima ownerId dari SESI dan menyaringnya
 * di SQL, sehingga listing orang lain tidak pernah terbaca (dibalas 404, bukan 403).
 */
import { sql } from 'kysely';
import { db } from '../../db/database.js';
import type { Trx } from '../../db/actor.js';
import { AppError, notFound } from '../../lib/errors.js';

type Executor = typeof db | Trx;

/** Mengunci baris listing milik pemilik untuk diubah di transaksi ini. */
export async function lockOwnedListing(trx: Trx, ownerId: string, listingId: string) {
  const row = await trx
    .selectFrom('boardinghouse')
    .select(['b_house_id', 'listing_status', 'place_name', 'archived_at'])
    .where('b_house_id', '=', listingId)
    .where('owner_id', '=', ownerId)
    .where('deleted_at', 'is', null)
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw notFound('Kos');
  return row;
}

export async function listOwnerListings(ownerId: string) {
  return db
    .selectFrom('boardinghouse as h')
    .where('h.owner_id', '=', ownerId)
    .where('h.deleted_at', 'is', null)
    .select([
      'h.b_house_id', 'h.place_name', 'h.address', 'h.city', 'h.district', 'h.house_type',
      'h.listing_status', 'h.moderation_note', 'h.submitted_at', 'h.reviewed_at', 'h.updated_at', 'h.archived_at',
      sql<number>`(select count(*) from room r where r.b_house_id = h.b_house_id and r.deleted_at is null)`.as('rooms'),
      sql<number>`(select count(*) from room r where r.b_house_id = h.b_house_id and r.deleted_at is null and r.room_status = 'Available')`.as('available_rooms'),
      sql<number | null>`(select min(monthly_price) from room r where r.b_house_id = h.b_house_id and r.deleted_at is null)`.as('min_price'),
      sql<number>`(select count(*) from roomphoto p where p.b_house_id = h.b_house_id and p.deleted_at is null)`.as('photos'),
      sql<number>`(select count(*) from booking b join room r on r.room_id = b.room_id
                   where r.b_house_id = h.b_house_id and b.booking_status = 'Pending')`.as('pending_bookings'),
      (eb) => eb.selectFrom('roomphoto as p').whereRef('p.b_house_id', '=', 'h.b_house_id').where('p.deleted_at', 'is', null)
        .select(sql<string | null>`coalesce(p.thumb_url, p.photo_url)`.as('u')).orderBy('p.sort_order').orderBy('p.photo_id').limit(1).as('cover'),
    ])
    .orderBy(sql`h.archived_at is not null`)
    .orderBy('h.updated_at', 'desc')
    .execute();
}

export async function findRoomsOfListings(listingIds: string[]) {
  if (!listingIds.length) return [];
  return db.selectFrom('room').select(['room_id', 'b_house_id', 'room_type', 'monthly_price'])
    .where('b_house_id', 'in', listingIds).where('deleted_at', 'is', null).execute();
}

export async function findOwnerListing(ownerId: string, listingId: string, exec: Executor = db) {
  return exec
    .selectFrom('boardinghouse')
    .selectAll()
    .where('b_house_id', '=', listingId)
    .where('owner_id', '=', ownerId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst();
}

export async function findHouseFacilityIds(listingId: string, exec: Executor = db) {
  const rows = await exec.selectFrom('house_facility').select('facility_id').where('b_house_id', '=', listingId).execute();
  return rows.map((r) => r.facility_id);
}

export async function findListingRooms(listingId: string, exec: Executor = db) {
  return exec
    .selectFrom('room as r')
    .where('r.b_house_id', '=', listingId)
    .where('r.deleted_at', 'is', null)
    .select([
      'r.room_id', 'r.room_number', 'r.room_floor', 'r.room_size', 'r.max_occupancy', 'r.monthly_price',
      'r.min_rent_months', 'r.room_status', 'r.room_notes', 'r.room_type',
      sql<string[]>`coalesce((select array_agg(rf.facility_id order by rf.facility_id) from roomfacility rf where rf.room_id = r.room_id), '{}')`.as('facility_ids'),
      sql<number>`(select count(*) from booking b where b.room_id = r.room_id and b.booking_status in ('Pending', 'AwaitingPayment', 'Confirmed', 'Active'))`.as('open_bookings'),
    ])
    .orderBy(sql`r.room_floor nulls first`)
    .orderBy(sql`length(r.room_number)`)
    .orderBy('r.room_number')
    .execute();
}

export async function findListingPhotos(listingId: string, exec: Executor = db) {
  return exec
    .selectFrom('roomphoto')
    .where('b_house_id', '=', listingId)
    .where('deleted_at', 'is', null)
    .select(['photo_id', 'room_id', 'photo_url', 'thumb_url', 'storage_key', 'width', 'height', 'sort_order'])
    .orderBy('sort_order')
    .orderBy('photo_id')
    .execute();
}

/** Mengganti seluruh fasilitas umum listing. Tipe fasilitas diperiksa trigger (harus Public). */
export async function replaceHouseFacilities(trx: Trx, listingId: string, facilityIds: string[]) {
  const before = await findHouseFacilityIds(listingId, trx);
  const same = before.length === facilityIds.length && before.every((id) => facilityIds.includes(id));
  if (same) return false;
  await assertFacilitiesOfType(trx, facilityIds, 'Public');
  await trx.deleteFrom('house_facility').where('b_house_id', '=', listingId).execute();
  if (facilityIds.length) {
    await trx.insertInto('house_facility').values(facilityIds.map((facility_id) => ({ b_house_id: listingId, facility_id }))).execute();
  }
  return true;
}

export async function assertFacilitiesOfType(exec: Executor, ids: string[], type: 'Room' | 'Public') {
  if (!ids.length) return;
  const rows = await exec.selectFrom('facility').select(['facility_id', 'facility_type']).where('facility_id', 'in', ids).execute();
  const wrong = ids.filter((id) => !rows.some((r) => r.facility_id === id && r.facility_type === type));
  if (wrong.length) {
    throw new AppError(400, 'VALIDATION_ERROR', type === 'Public'
      ? 'Ada fasilitas yang bukan fasilitas umum kos.'
      : 'Ada fasilitas yang bukan fasilitas kamar.', { facilityIds: wrong });
  }
}

export async function facilityCatalog() {
  return db.selectFrom('facility').select(['facility_id', 'facility_name', 'facility_type']).orderBy('facility_name').execute();
}
