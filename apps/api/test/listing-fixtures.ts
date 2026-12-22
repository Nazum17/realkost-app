/**
 * Fixture listing/booking untuk tes integrasi — data sungguhan di realkost_dev, milik akun
 * @test.realkost.invalid, dan dihapus cleanupFixtures().
 *
 * Beberapa skenario butuh kondisi masa lalu (sewa yang sudah selesai, batas bayar yang lewat).
 * Kondisi itu tidak bisa dibuat lewat aplikasi — memang sengaja. Tes membuatnya dengan
 * `session_replication_role = replica` (melewati trigger) HANYA di dalam transaksi fixture.
 */
import { sql } from 'kysely';
import sharp from 'sharp';
import { SYSTEM, withActor } from '../src/db/actor.js';
import { db } from '../src/db/database.js';
import type { Fixture } from './helpers.js';

export const LISTING_INPUT = {
  name: 'Kos Uji Lampu Teras',
  address: 'Jl. Pengujian No. 7',
  city: 'Kota Uji',
  district: 'Kecamatan Uji',
  type: 'Campur' as const,
  description: 'Kos uji dengan kamar terang, dekat kampus, dan akses kendaraan umum yang mudah dijangkau.',
  rules: 'Tamu menginap wajib lapor.',
  extraInfo: null,
  facilityIds: [] as string[],
};

/** Listing yang langsung tayang (dibuat sebagai system) dengan satu kamar Available. */
export async function createApprovedListing(owner: Fixture, opts: { price?: number; minRentMonths?: number; rooms?: number; deposit?: number } = {}) {
  return withActor(SYSTEM, async (trx) => {
    const { b_house_id } = await trx.insertInto('boardinghouse').values({
      owner_id: owner.id, place_name: 'Kos Uji Tayang', address: 'Jl. Tayang No. 1', city: 'Kota Uji', district: 'Kecamatan Uji',
      house_type: 'Campur', description: 'Listing uji yang sudah disetujui untuk skenario marketplace & booking.',
      listing_status: 'approved', deposit_amount: opts.deposit ?? 0,
    }).returning('b_house_id').executeTakeFirstOrThrow();
    const roomIds: string[] = [];
    for (let i = 1; i <= (opts.rooms ?? 1); i++) {
      const { room_id } = await trx.insertInto('room').values({
        b_house_id, room_number: `U${i}`, monthly_price: opts.price ?? 1_250_000, room_status: 'Available',
        max_occupancy: 1, min_rent_months: opts.minRentMonths ?? 1,
      }).returning('room_id').executeTakeFirstOrThrow();
      roomIds.push(room_id);
    }
    return { listingId: b_house_id, roomIds };
  });
}

/** Tanggal 'YYYY-MM-DD' relatif terhadap hari ini menurut database. */
export async function dbDate(offsetDays = 0): Promise<string> {
  const { rows } = await sql<{ d: string }>`select (current_date + ${offsetDays}::int)::text as d`.execute(db);
  return rows[0]!.d;
}

/** Menjalankan perubahan tanpa trigger (hanya untuk menyiapkan kondisi waktu di tes). */
export async function withoutTriggers(fn: (trx: Parameters<Parameters<typeof withActor>[1]>[0]) => Promise<void>) {
  await db.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    await fn(trx);
  });
}

/** Booking historis yang sudah Completed (masa sewa lewat) untuk tes ulasan. */
export async function createCompletedBooking(customer: Fixture, roomId: string) {
  let id = '';
  await withoutTriggers(async (trx) => {
    const row = await trx.insertInto('booking').values({
      room_id: roomId, cust_id: customer.id, booking_status: 'Completed',
      date_initiation: await dbDate(-100), rent_duration: 3,
      booking_date: await dbDate(-105), total_price: 3_750_000, price_per_month: 1_250_000,
      // Selesai ±8 hari lalu (CHECK: end_date = mulai + durasi).
      end_date: sql<string>`(current_date - 100 + interval '3 months')::date` as never,
    }).returning('booking_id').executeTakeFirstOrThrow();
    id = row.booking_id;
  });
  return id;
}

/** Gambar JPEG sungguhan (dengan EXIF) untuk tes unggah. */
export async function jpeg(width = 1200, height = 900, color = { r: 255, g: 185, b: 56 }) {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .withExifMerge({ IFD0: { Copyright: 'RAHASIA-EXIF', Artist: 'Kamera Uji' } })
    .jpeg({ quality: 85 })
    .toBuffer();
}
