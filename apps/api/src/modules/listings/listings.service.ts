import { AppError, notFound } from '../../lib/errors.js';
import { roomOccupancy } from '../property/occupancy.js';
import * as repo from './listings.repository.js';
import { shortName, toLocation, usablePhotoUrl, whatsappLink } from './listings.presenters.js';
import type { LatLng, ListingQuery } from './listings.schema.js';

const km1 = (d: number | null) => (d === null ? null : Math.round(d * 10) / 10);

export async function listListings(query: ListingQuery, near?: LatLng) {
  if (query.sort === 'distance' && !near) {
    throw new AppError(400, 'NEAR_REQUIRED', 'Izinkan lokasi untuk mengurutkan dari yang terdekat.');
  }
  const rows = await repo.findListings(query, near);
  const total = rows[0]?.total_count ?? 0;
  return {
    items: rows.map((r) => ({
      id: r.b_house_id,
      name: r.place_name,
      address: r.address,
      description: r.description,
      type: r.house_type,
      city: r.city,
      district: r.district,
      minPrice: r.min_price,
      maxPrice: r.max_price,
      totalRooms: r.total_rooms ?? 0,
      availableRooms: r.available_rooms ?? 0,
      rating: r.avg_rating,
      reviewCount: r.review_count ?? 0,
      coverPhotoUrl: usablePhotoUrl(r.cover_photo_url),
      highlights: (r.house_facilities ?? []).slice(0, 3),
      distanceKm: km1(r.distance_km),
      location: toLocation(r.latitude, r.longitude),
      isSample: r.is_sample,
    })),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

const iso = (d: Date | string | null) => (d === null ? null : d instanceof Date ? d.toISOString() : String(d));

export async function getListing(id: string) {
  const house = await repo.findListingById(id);
  // Listing yang belum disetujui / ditangguhkan / dihapus diperlakukan sama dengan tidak ada.
  if (!house) throw notFound('Kos');

  const [rooms, facilities, houseFacilities, photos, reviews, blocked, occ] = await Promise.all([
    repo.findRooms(id),
    repo.findRoomFacilities(id),
    repo.findHouseFacilities(id),
    repo.findPhotos(id),
    repo.findReviews(id),
    repo.findBlockedRanges(id),
    roomOccupancy([id]),
  ]);

  return {
    id: house.b_house_id,
    name: house.place_name,
    address: house.address,
    description: house.description,
    rules: house.rules,
    extraInfo: house.extra_info,
    deposit: house.deposit_amount,
    type: house.house_type,
    city: house.city,
    district: house.district,
    location: toLocation(house.latitude, house.longitude),
    isSample: house.is_sample,
    // Asal data properti nyata & bagian yang masih simulasi demo (ditampilkan berlabel).
    source: house.source_note ? { note: house.source_note, url: house.source_url } : null,
    simulatedFields: house.simulated_fields,
    minPrice: house.min_price,
    maxPrice: house.max_price,
    totalRooms: house.total_rooms ?? 0,
    availableRooms: house.available_rooms ?? 0,
    rating: house.avg_rating,
    reviewCount: house.review_count ?? 0,
    owner: {
      name: house.owner_name,
      memberSince: iso(house.owner_since),
      whatsappUrl: whatsappLink(house.owner_phone_num, house.place_name),
    },
    facilities: houseFacilities.map((f) => ({ id: f.facility_id, name: f.facility_name })),
    rooms: rooms.map((r) => ({
      id: r.room_id,
      number: r.room_number,
      type: r.room_type,
      floor: r.room_floor,
      size: r.room_size,
      maxOccupancy: r.max_occupancy,
      monthlyPrice: r.monthly_price,
      minRentMonths: r.min_rent_months,
      notes: r.room_notes,
      status: r.room_status,
      isAvailable: r.room_status === 'Available',
      // Status hunian publik: tanpa identitas penyewa, hanya tanggal.
      occupancy: (() => {
        const o = occ.get(r.room_id);
        return o ? { state: o.state, start: o.start, end: o.end } : { state: 'available' as const, start: null, end: null };
      })(),
      // Tanggal yang sudah dipesan orang lain: customer bisa memilih tanggal mulai di luar rentang ini.
      bookedRanges: blocked.filter((b) => b.room_id === r.room_id).map((b) => ({ start: b.date_initiation, end: b.end_date })),
      facilities: facilities
        .filter((f) => f.room_id === r.room_id)
        .map((f) => ({ id: f.facility_id, name: f.facility_name, quantity: f.total_facility ?? 1 })),
    })),
    photos: photos.map((p) => ({
      id: p.photo_id,
      roomId: p.room_id,
      url: usablePhotoUrl(p.photo_url),
      thumbUrl: usablePhotoUrl(p.thumb_url ?? p.photo_url),
      width: p.width,
      height: p.height,
      credit: p.credit,
      creditUrl: p.credit_url,
    })),
    reviews: reviews.map((rv) => ({
      id: rv.review_id,
      rating: rv.rating,
      comment: rv.comment,
      date: iso(rv.review_date),
      author: shortName(rv.cust_name),
      ownerReply: rv.owner_reply ? { text: rv.owner_reply, date: iso(rv.owner_replied_at) } : null,
    })),
  };
}

/** Ringkasan berdampingan maksimal 3 kos; kos yang tidak tayang dilaporkan di missingIds. */
export async function compareListings(ids: string[]) {
  const rows = await repo.findCompare(ids);
  const byId = new Map(rows.map((r) => [r.b_house_id, r]));
  const items = ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    return [{
      id: r.b_house_id,
      name: r.place_name,
      coverPhotoUrl: usablePhotoUrl(r.cover_photo_url),
      isSample: r.is_sample,
      type: r.house_type,
      city: r.city,
      district: r.district,
      address: r.address,
      minPrice: r.min_price,
      maxPrice: r.max_price,
      availableRooms: r.available_rooms ?? 0,
      totalRooms: r.total_rooms ?? 0,
      rating: r.avg_rating,
      reviewCount: r.review_count ?? 0,
      houseFacilities: r.house_facilities ?? [],
      roomFacilities: r.room_facilities ?? [],
      location: toLocation(r.latitude, r.longitude),
    }];
  });
  return { items, missingIds: ids.filter((id) => !byId.has(id)) };
}
