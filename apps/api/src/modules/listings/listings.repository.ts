import { sql } from 'kysely';
import { db } from '../../db/database.js';
import type { LatLng, ListingQuery } from './listings.schema.js';

/**
 * Akses data marketplace publik. Semua query memakai Kysely (berparameter).
 *
 * Aturan tayang (satu tempat, dipakai semua query publik):
 *  - listing_status = 'approved', belum dihapus, dan tidak diarsipkan pemilik,
 *  - akun pemilik aktif (pemilik yang ditangguhkan otomatis tidak tampil),
 *  - kamar & foto yang dihapus tidak dihitung, ulasan yang disembunyikan moderator tidak tampil.
 */
/** Syarat tayang publik untuk alias `bh` (boardinghouse). */
export const publicListing = sql<boolean>`(bh.listing_status = 'approved' and bh.deleted_at is null and bh.archived_at is null and exists (
  select 1 from owner o_pub where o_pub.owner_id = bh.owner_id and o_pub.account_status = 'Active' and o_pub.deleted_at is null))`;

function baseListingQuery() {
  return db
    .with('room_stats', (q) =>
      q
        .selectFrom('room')
        .where('deleted_at', 'is', null)
        .select([
          'b_house_id',
          sql<number>`min(monthly_price)`.as('min_price'),
          sql<number>`max(monthly_price)`.as('max_price'),
          sql<number>`count(*)`.as('total_rooms'),
          sql<number>`count(*) filter (where room_status = 'Available')`.as('available_rooms'),
        ])
        .groupBy('b_house_id'),
    )
    .with('ratings', (q) =>
      q
        .selectFrom('customerreview')
        .where('review_status', '=', 'published')
        .where('deleted_at', 'is', null)
        .select([
          'b_house_id',
          sql<number>`round(avg(rating)::numeric, 1)`.as('avg_rating'),
          sql<number>`count(*)`.as('review_count'),
        ])
        .groupBy('b_house_id'),
    )
    .selectFrom('boardinghouse as bh')
    .leftJoin('room_stats as rs', 'rs.b_house_id', 'bh.b_house_id')
    .leftJoin('ratings as rt', 'rt.b_house_id', 'bh.b_house_id')
    .where(publicListing);
}

/** Jarak garis lurus (km, haversine) dari posisi penyewa ke titik kos; NULL bila kos belum bertitik. */
function distanceKm(near: LatLng | undefined) {
  if (!near) return sql<number | null>`null::float8`;
  return sql<number | null>`(6371 * 2 * asin(sqrt(
    power(sin(radians(bh.latitude::float8 - ${near.lat}::float8) / 2), 2)
    + cos(radians(${near.lat}::float8)) * cos(radians(bh.latitude::float8))
      * power(sin(radians(bh.longitude::float8 - ${near.lng}::float8) / 2), 2))))`;
}

export async function findListings(query: ListingQuery, near?: LatLng) {
  let q = baseListingQuery();

  if (query.q) {
    const term = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    q = q.where((eb) => eb.or([eb('bh.place_name', 'ilike', term), eb('bh.address', 'ilike', term), eb('bh.district', 'ilike', term)]));
  }
  if (query.city) q = q.where(sql`lower(bh.city)`, '=', query.city.toLowerCase());
  if (query.district) q = q.where(sql`lower(bh.district)`, '=', query.district.toLowerCase());
  if (query.type) q = q.where('bh.house_type', '=', query.type);
  if (query.minRating !== undefined) q = q.where('rt.avg_rating', '>=', query.minRating);

  // Harga & ketersediaan dinilai per KAMAR: kos lolos bila ada kamar yang memenuhi semuanya sekaligus.
  if (query.minPrice !== undefined || query.maxPrice !== undefined || query.available || query.months !== undefined) {
    q = q.where(({ exists, selectFrom }) =>
      exists(
        selectFrom('room as r')
          .whereRef('r.b_house_id', '=', 'bh.b_house_id')
          .where('r.deleted_at', 'is', null)
          .$if(query.minPrice !== undefined, (s) => s.where('r.monthly_price', '>=', query.minPrice!))
          .$if(query.maxPrice !== undefined, (s) => s.where('r.monthly_price', '<=', query.maxPrice!))
          .$if(!!query.available, (s) => s.where('r.room_status', '=', 'Available'))
          .$if(query.months !== undefined, (s) => s.where('r.min_rent_months', '<=', query.months!))
          .select(sql`1`.as('one')),
      ),
    );
  }

  for (const facilityId of query.facilities ?? []) {
    // Fasilitas umum (house_facility) atau fasilitas di minimal satu kamar.
    q = q.where(({ exists, selectFrom, or }) =>
      or([
        exists(
          selectFrom('house_facility as hf').whereRef('hf.b_house_id', '=', 'bh.b_house_id')
            .where('hf.facility_id', '=', facilityId).select(sql`1`.as('one')),
        ),
        exists(
          selectFrom('room as r')
            .innerJoin('roomfacility as rf', 'rf.room_id', 'r.room_id')
            .whereRef('r.b_house_id', '=', 'bh.b_house_id')
            .where('r.deleted_at', 'is', null)
            .where('rf.facility_id', '=', facilityId)
            .select(sql`1`.as('one')),
        ),
      ]),
    );
  }

  const order =
    query.sort === 'distance'
      ? sql`distance_km asc nulls last`
      : query.sort === 'price_desc'
      ? sql`rs.min_price desc nulls last`
      : query.sort === 'rating_desc'
        ? sql`rt.avg_rating desc nulls last, rt.review_count desc nulls last`
        : query.sort === 'newest'
          ? sql`bh.reviewed_at desc nulls last`
          : sql`rs.min_price asc nulls last`;

  return q
    .select([
      'bh.b_house_id',
      'bh.place_name',
      'bh.address',
      'bh.description',
      'bh.house_type',
      'bh.city',
      'bh.district',
      'rs.min_price',
      'rs.max_price',
      'rs.total_rooms',
      'rs.available_rooms',
      'rt.avg_rating',
      'rt.review_count',
      'bh.latitude',
      'bh.longitude',
      'bh.is_sample',
      (eb) =>
        eb
          .selectFrom('roomphoto as p')
          .whereRef('p.b_house_id', '=', 'bh.b_house_id')
          .where('p.deleted_at', 'is', null)
          .select(sql<string>`coalesce(p.thumb_url, p.photo_url)`.as('u'))
          .orderBy('p.sort_order')
          .orderBy('p.photo_id')
          .limit(1)
          .as('cover_photo_url'),
      (eb) =>
        eb
          .selectFrom('house_facility as hf')
          .innerJoin('facility as f', 'f.facility_id', 'hf.facility_id')
          .whereRef('hf.b_house_id', '=', 'bh.b_house_id')
          .select(sql<string[]>`array_agg(f.facility_name order by f.facility_name)`.as('names'))
          .as('house_facilities'),
      distanceKm(near).as('distance_km'),
      sql<number>`count(*) over ()`.as('total_count'),
    ])
    .orderBy(order)
    .orderBy('bh.b_house_id')
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .execute();
}

export async function findListingById(id: string) {
  return baseListingQuery()
    .innerJoin('owner as o', 'o.owner_id', 'bh.owner_id')
    .where('bh.b_house_id', '=', id)
    .select([
      'bh.b_house_id',
      'bh.place_name',
      'bh.address',
      'bh.description',
      'bh.rules',
      'bh.extra_info',
      'bh.deposit_amount',
      'bh.is_sample',
      'bh.source_note',
      'bh.source_url',
      'bh.simulated_fields',
      'bh.house_type',
      'bh.city',
      'bh.district',
      'bh.latitude',
      'bh.longitude',
      'rs.min_price',
      'rs.max_price',
      'rs.total_rooms',
      'rs.available_rooms',
      'rt.avg_rating',
      'rt.review_count',
      'o.owner_name',
      'o.owner_phone_num',
      'o.created_at as owner_since',
    ])
    .executeTakeFirst();
}

export async function findRooms(houseId: string) {
  return db
    .selectFrom('room')
    .where('b_house_id', '=', houseId)
    .where('deleted_at', 'is', null)
    .select(['room_id', 'room_number', 'room_type', 'room_floor', 'room_size', 'max_occupancy', 'monthly_price', 'room_status', 'min_rent_months', 'room_notes'])
    .orderBy('monthly_price')
    .orderBy(sql`length(room_number)`)
    .orderBy('room_number')
    .execute();
}

/**
 * Rentang tanggal yang sudah terkunci per kamar (booking yang sudah diterima / dibayar / berjalan).
 * Hanya tanggal yang dikirim — tanpa identitas penyewa.
 */
export async function findBlockedRanges(houseId: string) {
  return db
    .selectFrom('booking as b')
    .innerJoin('room as r', 'r.room_id', 'b.room_id')
    .where('r.b_house_id', '=', houseId)
    .where('b.booking_status', 'in', ['AwaitingPayment', 'Confirmed', 'Active'])
    .where('b.end_date', '>', sql<string>`current_date`)
    .select(['b.room_id', 'b.date_initiation', 'b.end_date'])
    .orderBy('b.date_initiation')
    .execute();
}

export async function findRoomFacilities(houseId: string) {
  return db
    .selectFrom('roomfacility as rf')
    .innerJoin('room as r', 'r.room_id', 'rf.room_id')
    .innerJoin('facility as f', 'f.facility_id', 'rf.facility_id')
    .where('r.b_house_id', '=', houseId)
    .where('r.deleted_at', 'is', null)
    .select(['rf.room_id', 'f.facility_id', 'f.facility_name', 'f.facility_type', 'rf.total_facility'])
    .orderBy('f.facility_name')
    .execute();
}

export async function findHouseFacilities(houseId: string) {
  return db
    .selectFrom('house_facility as hf')
    .innerJoin('facility as f', 'f.facility_id', 'hf.facility_id')
    .where('hf.b_house_id', '=', houseId)
    .select(['f.facility_id', 'f.facility_name'])
    .orderBy('f.facility_name')
    .execute();
}

export async function findPhotos(houseId: string) {
  return db
    .selectFrom('roomphoto')
    .where('b_house_id', '=', houseId)
    .where('deleted_at', 'is', null)
    .select(['photo_id', 'room_id', 'photo_url', 'thumb_url', 'width', 'height', 'credit', 'credit_url'])
    .orderBy('sort_order')
    .orderBy('photo_id')
    .execute();
}

export async function findReviews(houseId: string) {
  return db
    .selectFrom('customerreview as cr')
    .innerJoin('customer as c', 'c.cust_id', 'cr.cust_id')
    .where('cr.b_house_id', '=', houseId)
    .where('cr.review_status', '=', 'published')
    .where('cr.deleted_at', 'is', null)
    .select(['cr.review_id', 'cr.rating', 'cr.comment', 'cr.review_date', 'cr.owner_reply', 'cr.owner_replied_at', 'c.cust_name'])
    .orderBy('cr.review_date', 'desc')
    .limit(30)
    .execute();
}

/** Data perbandingan (hanya kos yang tayang). Urutan diatur service sesuai permintaan. */
export async function findCompare(ids: string[]) {
  return baseListingQuery()
    .where('bh.b_house_id', 'in', ids)
    .select([
      'bh.b_house_id',
      'bh.place_name',
      'bh.address',
      'bh.house_type',
      'bh.city',
      'bh.district',
      'bh.latitude',
      'bh.longitude',
      'bh.is_sample',
      'rs.min_price',
      'rs.max_price',
      'rs.total_rooms',
      'rs.available_rooms',
      'rt.avg_rating',
      'rt.review_count',
      (eb) =>
        eb
          .selectFrom('roomphoto as p')
          .whereRef('p.b_house_id', '=', 'bh.b_house_id')
          .where('p.deleted_at', 'is', null)
          .select(sql<string>`coalesce(p.thumb_url, p.photo_url)`.as('u'))
          .orderBy('p.sort_order')
          .orderBy('p.photo_id')
          .limit(1)
          .as('cover_photo_url'),
      (eb) =>
        eb
          .selectFrom('house_facility as hf')
          .innerJoin('facility as f', 'f.facility_id', 'hf.facility_id')
          .whereRef('hf.b_house_id', '=', 'bh.b_house_id')
          .select(sql<string[]>`array_agg(f.facility_name order by f.facility_name)`.as('names'))
          .as('house_facilities'),
      (eb) =>
        eb
          .selectFrom('roomfacility as rf')
          .innerJoin('room as r', 'r.room_id', 'rf.room_id')
          .innerJoin('facility as f', 'f.facility_id', 'rf.facility_id')
          .whereRef('r.b_house_id', '=', 'bh.b_house_id')
          .where('r.deleted_at', 'is', null)
          .select(sql<string[]>`array_agg(distinct f.facility_name order by f.facility_name)`.as('names'))
          .as('room_facilities'),
    ])
    .execute();
}
