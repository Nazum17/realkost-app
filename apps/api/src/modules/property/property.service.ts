/**
 * Property Management: listing kos milik pemilik.
 *
 * Aturan status ditegakkan di DUA lapis:
 *  - Aplikasi: memberi pesan yang jelas sebelum menulis (mis. syarat kirim ke moderasi).
 *  - Database (trigger M05): sumber kebenaran — transisi yang tidak sah ditolak walau
 *    ada bug di aplikasi atau akses langsung ke database.
 */
import { sql } from 'kysely';
import { actorOf, withActor, type Trx } from '../../db/actor.js';
import type { Account } from '../auth/accounts.repository.js';
import { AppError } from '../../lib/errors.js';
import { toLocation, usablePhotoUrl } from '../listings/listings.presenters.js';
import { countStates, roomOccupancy, type OccupancyState } from './occupancy.js';
import * as repo from './property.repository.js';
import type { ListingInput, ListingPatchInput } from './property.schema.js';

export const SUBMIT_RULES = { minPhotos: 3, minRooms: 1, minDescription: 30 } as const;

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draf',
  pending_review: 'Menunggu verifikasi',
  approved: 'Tayang',
  rejected: 'Perlu perbaikan',
  suspended: 'Ditangguhkan',
};

export async function listMine(owner: Account) {
  const rows = await repo.listOwnerListings(owner.id);
  const ids = rows.map((h) => h.b_house_id);
  const [occ, roomRows] = await Promise.all([roomOccupancy(ids), repo.findRoomsOfListings(ids)]);
  return rows.map((h) => {
    const rooms = roomRows.filter((r) => r.b_house_id === h.b_house_id);
    const stateOf = (id: string): OccupancyState => occ.get(id)?.state ?? 'available';
    // Statistik per tipe kamar dari database; pengajuan yang belum diterima tidak dihitung terisi.
    const types = [...new Set(rooms.map((r) => r.room_type ?? 'Tanpa tipe'))].map((type) => {
      const of = rooms.filter((r) => (r.room_type ?? 'Tanpa tipe') === type);
      return { type, minPrice: Math.min(...of.map((r) => r.monthly_price)), ...countStates(of.map((r) => stateOf(r.room_id))) };
    });
    return {
    id: h.b_house_id,
    name: h.place_name,
    address: h.address,
    city: h.city,
    district: h.district,
    type: h.house_type,
    status: h.listing_status,
    statusLabel: STATUS_LABEL[h.listing_status],
    moderationNote: h.moderation_note,
    submittedAt: h.submitted_at?.toISOString() ?? null,
    reviewedAt: h.reviewed_at?.toISOString() ?? null,
    updatedAt: h.updated_at.toISOString(),
    rooms: h.rooms,
    availableRooms: h.available_rooms,
    minPrice: h.min_price,
    photos: h.photos,
    pendingBookings: h.pending_bookings,
    coverUrl: usablePhotoUrl(h.cover),
    archivedAt: h.archived_at?.toISOString() ?? null,
    occupancy: countStates(rooms.map((r) => stateOf(r.room_id))),
    roomTypes: types,
  };
  });
}

export async function getMine(owner: Account, listingId: string) {
  const house = await repo.findOwnerListing(owner.id, listingId);
  if (!house) throw new AppError(404, 'NOT_FOUND', 'Kos tidak ditemukan.');
  const [facilityIds, rooms, photos] = await Promise.all([
    repo.findHouseFacilityIds(listingId),
    repo.findListingRooms(listingId),
    repo.findListingPhotos(listingId),
  ]);
  const missing = submitBlockers(house, rooms.length, photos.length);
  const occ = await roomOccupancy([listingId]);
  return {
    id: house.b_house_id,
    name: house.place_name,
    address: house.address,
    city: house.city,
    district: house.district,
    type: house.house_type,
    description: house.description,
    rules: house.rules,
    extraInfo: house.extra_info,
    deposit: house.deposit_amount,
    location: toLocation(house.latitude, house.longitude),
    facilityIds,
    status: house.listing_status,
    statusLabel: STATUS_LABEL[house.listing_status],
    moderationNote: house.moderation_note,
    submittedAt: house.submitted_at?.toISOString() ?? null,
    reviewedAt: house.reviewed_at?.toISOString() ?? null,
    canSubmit: (house.listing_status === 'draft' || house.listing_status === 'rejected') && missing.length === 0,
    submitBlockers: missing,
    archivedAt: house.archived_at?.toISOString() ?? null,
    archiveReason: house.archive_reason,
    sourceNote: house.source_note,
    sourceUrl: house.source_url,
    simulatedFields: house.simulated_fields,
    rooms: rooms.map((r) => ({ ...presentRoom(r), occupancy: occ.get(r.room_id) ?? null })),
    photos: photos.map((p) => ({
      id: p.photo_id,
      roomId: p.room_id,
      url: usablePhotoUrl(p.photo_url),
      thumbUrl: usablePhotoUrl(p.thumb_url ?? p.photo_url),
      width: p.width,
      height: p.height,
      // Foto data lama yang tautannya tidak bisa dimuat: pemilik disarankan menggantinya.
      broken: usablePhotoUrl(p.photo_url) === null,
    })),
  };
}

export type RoomRow = Awaited<ReturnType<typeof repo.findListingRooms>>[number];
export const presentRoom = (r: RoomRow) => ({
  id: r.room_id,
  number: r.room_number,
  type: r.room_type,
  floor: r.room_floor,
  size: r.room_size,
  maxOccupancy: r.max_occupancy,
  monthlyPrice: r.monthly_price,
  minRentMonths: r.min_rent_months,
  status: r.room_status,
  notes: r.room_notes,
  facilityIds: r.facility_ids,
  openBookings: r.open_bookings,
});

/** Syarat sebelum listing boleh dikirim ke moderator. Kosong = siap. */
export function submitBlockers(
  house: { description: string | null; city: string | null; district: string | null; house_type: string | null },
  rooms: number,
  photos: number,
): string[] {
  const out: string[] = [];
  if (!house.city || !house.district || !house.house_type) out.push('Lengkapi kota, kecamatan, dan tipe kos.');
  if ((house.description?.trim().length ?? 0) < SUBMIT_RULES.minDescription) {
    out.push(`Tulis deskripsi minimal ${SUBMIT_RULES.minDescription} karakter.`);
  }
  if (rooms < SUBMIT_RULES.minRooms) out.push('Tambahkan minimal satu kamar beserta harganya.');
  if (photos < SUBMIT_RULES.minPhotos) out.push(`Unggah minimal ${SUBMIT_RULES.minPhotos} foto.`);
  return out;
}

const toColumns = (input: ListingPatchInput) => ({
  ...(input.name !== undefined && { place_name: input.name }),
  ...(input.address !== undefined && { address: input.address }),
  ...(input.city !== undefined && { city: input.city }),
  ...(input.district !== undefined && { district: input.district }),
  ...(input.type !== undefined && { house_type: input.type }),
  ...(input.description !== undefined && { description: input.description }),
  ...(input.rules !== undefined && { rules: input.rules }),
  ...(input.extraInfo !== undefined && { extra_info: input.extraInfo }),
  ...(input.deposit !== undefined && { deposit_amount: input.deposit }),
  ...(input.location !== undefined && { latitude: input.location?.lat ?? null, longitude: input.location?.lng ?? null }),
});

export async function createListing(owner: Account, input: ListingInput) {
  return withActor(actorOf(owner), async (trx) => {
    const { b_house_id } = await trx
      .insertInto('boardinghouse')
      .values({
        owner_id: owner.id,
        place_name: input.name,
        address: input.address,
        city: input.city,
        district: input.district,
        house_type: input.type,
        description: input.description ?? null,
        rules: input.rules ?? null,
        extra_info: input.extraInfo ?? null,
        deposit_amount: input.deposit ?? 0,
        latitude: input.location?.lat ?? null,
        longitude: input.location?.lng ?? null,
      })
      .returning('b_house_id')
      .executeTakeFirstOrThrow();
    await repo.replaceHouseFacilities(trx, b_house_id, input.facilityIds);
    return b_house_id;
  });
}

/**
 * Listing yang sudah tayang dan isinya berubah (termasuk fasilitas/foto) wajib ditinjau ulang,
 * supaya isi tidak bisa diganti diam-diam setelah disetujui.
 */
export async function requireReReview(trx: Trx, listingId: string) {
  await sql`select set_config('realkost.photo_change', 'on', true)`.execute(trx);
  await trx.updateTable('boardinghouse').set({ listing_status: 'pending_review' })
    .where('b_house_id', '=', listingId).where('listing_status', '=', 'approved').execute();
  await sql`select set_config('realkost.photo_change', '', true)`.execute(trx);
}

export async function updateListing(owner: Account, listingId: string, input: ListingPatchInput) {
  await withActor(actorOf(owner), async (trx) => {
    const current = await repo.lockOwnedListing(trx, owner.id, listingId);
    if (current.listing_status === 'suspended') {
      throw new AppError(409, 'LISTING_SUSPENDED', 'Listing yang ditangguhkan tidak bisa diubah. Hubungi tim RealKost.');
    }
    const columns = toColumns(input);
    if (Object.keys(columns).length) {
      // Trigger memindahkan listing tayang ke "menunggu verifikasi" bila isinya berubah.
      await trx.updateTable('boardinghouse').set(columns).where('b_house_id', '=', listingId).execute();
    }
    if (input.facilityIds !== undefined) {
      const changed = await repo.replaceHouseFacilities(trx, listingId, input.facilityIds);
      if (changed) await requireReReview(trx, listingId);
    }
  });
}

export async function submitListing(owner: Account, listingId: string) {
  await withActor(actorOf(owner), async (trx) => {
    const current = await repo.lockOwnedListing(trx, owner.id, listingId);
    if (current.listing_status !== 'draft' && current.listing_status !== 'rejected') {
      throw new AppError(409, 'INVALID_STATUS', 'Hanya draf atau listing yang perlu perbaikan yang bisa dikirim ke verifikasi.');
    }
    const house = await repo.findOwnerListing(owner.id, listingId, trx);
    const [rooms, photos] = await Promise.all([repo.findListingRooms(listingId, trx), repo.findListingPhotos(listingId, trx)]);
    const usablePhotos = photos.filter((p) => usablePhotoUrl(p.photo_url) !== null).length;
    const missing = submitBlockers(house!, rooms.length, usablePhotos);
    if (missing.length) throw new AppError(422, 'LISTING_INCOMPLETE', 'Listing belum lengkap.', { missing });
    await trx.updateTable('boardinghouse').set({ listing_status: 'pending_review' }).where('b_house_id', '=', listingId).execute();
  });
}

export async function withdrawListing(owner: Account, listingId: string) {
  await withActor(actorOf(owner), async (trx) => {
    const current = await repo.lockOwnedListing(trx, owner.id, listingId);
    if (current.listing_status !== 'pending_review') {
      throw new AppError(409, 'INVALID_STATUS', 'Hanya listing yang menunggu verifikasi yang bisa ditarik kembali.');
    }
    await trx.updateTable('boardinghouse').set({ listing_status: 'draft' }).where('b_house_id', '=', listingId).execute();
  });
}

/**
 * Hapus permanen dari daftar pemilik (soft delete) hanya untuk listing yang belum pernah punya booking.
 * Listing yang punya riwayat booking diarsipkan (archive.service), supaya riwayat transaksi tetap utuh.
 */
export async function deleteListing(owner: Account, listingId: string) {
  await withActor(actorOf(owner), async (trx) => {
    await repo.lockOwnedListing(trx, owner.id, listingId);
    const history = await trx.selectFrom('booking as b').innerJoin('room as r', 'r.room_id', 'b.room_id')
      .where('r.b_house_id', '=', listingId).select('b.booking_id').limit(1).executeTakeFirst();
    if (history) throw new AppError(409, 'HAS_HISTORY', 'Kos ini punya riwayat pesanan. Arsipkan saja supaya riwayatnya tetap tersimpan.');
    await trx.updateTable('boardinghouse').set({ deleted_at: new Date() }).where('b_house_id', '=', listingId).execute();
  });
}
