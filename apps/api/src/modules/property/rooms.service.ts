/**
 * Room Management. Konsistensi dengan booking dijaga trigger M06:
 *  - kamar Occupied dengan booking Active tidak bisa diubah statusnya,
 *  - kamar dengan booking yang sudah diterima tidak bisa ditutup (Unavailable),
 *  - kamar dengan booking berjalan tidak bisa dihapus.
 * Perubahan kamar (harga, status) TIDAK memicu verifikasi ulang: itu operasional harian pemilik.
 */
import { actorOf, withActor, type Trx } from '../../db/actor.js';
import { AppError, notFound } from '../../lib/errors.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import type { Account } from '../auth/accounts.repository.js';
import * as repo from './property.repository.js';
import type { RoomInput, RoomPatchInput } from './property.schema.js';

const duplicateNumber = () => new AppError(409, 'ROOM_NUMBER_TAKEN', 'Nomor kamar sudah dipakai di kos ini.', { field: 'number' });

async function replaceRoomFacilities(trx: Trx, roomId: string, facilityIds: string[]) {
  await repo.assertFacilitiesOfType(trx, facilityIds, 'Room');
  await trx.deleteFrom('roomfacility').where('room_id', '=', roomId).execute();
  if (facilityIds.length) {
    await trx.insertInto('roomfacility').values(facilityIds.map((facility_id) => ({ room_id: roomId, facility_id, total_facility: 1 }))).execute();
  }
}

async function lockOwnedRoom(trx: Trx, listingId: string, roomId: string) {
  const room = await trx.selectFrom('room').select(['room_id', 'room_status'])
    .where('room_id', '=', roomId).where('b_house_id', '=', listingId).where('deleted_at', 'is', null)
    .forUpdate().executeTakeFirst();
  if (!room) throw notFound('Kamar');
  return room;
}

export async function createRoom(owner: Account, listingId: string, input: RoomInput) {
  try {
    return await withActor(actorOf(owner), async (trx) => {
      const house = await repo.lockOwnedListing(trx, owner.id, listingId);
      if (house.listing_status === 'suspended') throw new AppError(409, 'LISTING_SUSPENDED', 'Listing yang ditangguhkan tidak bisa diubah.');
      const { room_id } = await trx.insertInto('room').values({
        b_house_id: listingId,
        room_number: input.number,
        room_type: input.type ?? null,
        room_floor: input.floor ?? null,
        room_size: input.size ?? null,
        max_occupancy: input.maxOccupancy,
        monthly_price: input.monthlyPrice,
        min_rent_months: input.minRentMonths,
        room_status: input.status,
        room_notes: input.notes ?? null,
      }).returning('room_id').executeTakeFirstOrThrow();
      await replaceRoomFacilities(trx, room_id, input.facilityIds);
      return room_id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateNumber();
    throw err;
  }
}

export async function updateRoom(owner: Account, listingId: string, roomId: string, input: RoomPatchInput) {
  try {
    await withActor(actorOf(owner), async (trx) => {
      await repo.lockOwnedListing(trx, owner.id, listingId);
      await lockOwnedRoom(trx, listingId, roomId);
      const set = {
        ...(input.number !== undefined && { room_number: input.number }),
        ...(input.type !== undefined && { room_type: input.type }),
        ...(input.floor !== undefined && { room_floor: input.floor }),
        ...(input.size !== undefined && { room_size: input.size }),
        ...(input.maxOccupancy !== undefined && { max_occupancy: input.maxOccupancy }),
        ...(input.monthlyPrice !== undefined && { monthly_price: input.monthlyPrice }),
        ...(input.minRentMonths !== undefined && { min_rent_months: input.minRentMonths }),
        ...(input.status !== undefined && { room_status: input.status }),
        ...(input.notes !== undefined && { room_notes: input.notes }),
      };
      if (Object.keys(set).length) await trx.updateTable('room').set(set).where('room_id', '=', roomId).execute();
      if (input.facilityIds !== undefined) await replaceRoomFacilities(trx, roomId, input.facilityIds);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateNumber();
    throw err;
  }
}

export async function deleteRoom(owner: Account, listingId: string, roomId: string) {
  await withActor(actorOf(owner), async (trx) => {
    const house = await repo.lockOwnedListing(trx, owner.id, listingId);
    await lockOwnedRoom(trx, listingId, roomId);
    if (house.listing_status !== 'draft' && house.listing_status !== 'rejected') {
      const { n } = await trx.selectFrom('room').select((eb) => eb.fn.countAll<number>().as('n'))
        .where('b_house_id', '=', listingId).where('deleted_at', 'is', null).executeTakeFirstOrThrow();
      if (Number(n) <= 1) throw new AppError(409, 'LAST_ROOM', 'Listing yang sudah dikirim harus punya minimal satu kamar.');
    }
    await trx.updateTable('room').set({ deleted_at: new Date() }).where('room_id', '=', roomId).execute();
    // Foto yang ditautkan ke kamar ini tetap menjadi foto umum kos.
    await trx.updateTable('roomphoto').set({ room_id: null }).where('room_id', '=', roomId).execute();
  });
}
