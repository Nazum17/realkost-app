/**
 * Status hunian kamar yang diturunkan dari booking (satu sumber untuk pemilik, publik, dan statistik).
 *
 *   occupied    : ada booking Active (penyewa sudah masuk), atau pemilik menandai kamar Terisi secara manual
 *   reserved    : sudah diterima pemilik tetapi penyewa belum masuk (menunggu bayar / sudah bayar, tanggal mulai di depan)
 *   maintenance : kamar ditutup pemilik (perbaikan)
 *   available   : selain itu
 * Pengajuan yang belum diterima (Pending) TIDAK membuat kamar terisi; hanya dihitung sebagai `pendingRequests`.
 */
import { sql } from 'kysely';
import { db } from '../../db/database.js';
import type { Trx } from '../../db/actor.js';

export type OccupancyState = 'occupied' | 'reserved' | 'maintenance' | 'available';

export interface RoomOccupancy {
  state: OccupancyState;
  /** Booking yang menentukan status (Active, atau penerimaan terdekat). Null bila tidak ada. */
  bookingId: string | null;
  bookingStatus: string | null;
  tenantName: string | null;
  start: string | null;
  end: string | null;
  pendingRequests: number;
}

interface Row {
  room_id: string;
  room_status: string;
  active_id: string | null; active_start: string | null; active_end: string | null; active_tenant: string | null;
  next_id: string | null; next_status: string | null; next_start: string | null; next_end: string | null; next_tenant: string | null;
  pending: number;
}

export function occupancyOf(r: Row): RoomOccupancy {
  const pendingRequests = Number(r.pending ?? 0);
  const base = { pendingRequests };
  if (r.active_id) {
    return { ...base, state: 'occupied', bookingId: r.active_id, bookingStatus: 'Active', tenantName: r.active_tenant, start: r.active_start, end: r.active_end };
  }
  if (r.room_status === 'Occupied') return { ...base, state: 'occupied', bookingId: null, bookingStatus: null, tenantName: null, start: null, end: null };
  if (r.room_status === 'Unavailable') return { ...base, state: 'maintenance', bookingId: null, bookingStatus: null, tenantName: null, start: null, end: null };
  if (r.next_id) {
    return { ...base, state: 'reserved', bookingId: r.next_id, bookingStatus: r.next_status, tenantName: r.next_tenant, start: r.next_start, end: r.next_end };
  }
  return { ...base, state: 'available', bookingId: null, bookingStatus: null, tenantName: null, start: null, end: null };
}

/** Hunian per kamar untuk sekumpulan kos. */
export async function roomOccupancy(listingIds: string[], exec: typeof db | Trx = db): Promise<Map<string, RoomOccupancy>> {
  if (!listingIds.length) return new Map();
  const { rows } = await sql<Row>`
    select r.room_id, r.room_status,
           a.booking_id active_id, a.date_initiation::text active_start, a.end_date::text active_end, a.cust_name active_tenant,
           n.booking_id next_id, n.booking_status next_status, n.date_initiation::text next_start, n.end_date::text next_end, n.cust_name next_tenant,
           (select count(*) from booking p where p.room_id = r.room_id and p.booking_status = 'Pending')::int pending
    from room r
    left join lateral (
      select b.booking_id, b.date_initiation, b.end_date, c.cust_name from booking b join customer c on c.cust_id = b.cust_id
      where b.room_id = r.room_id and b.booking_status = 'Active' order by b.date_initiation limit 1) a on true
    left join lateral (
      select b.booking_id, b.booking_status, b.date_initiation, b.end_date, c.cust_name from booking b join customer c on c.cust_id = b.cust_id
      where b.room_id = r.room_id and b.booking_status in ('AwaitingPayment', 'Confirmed') and b.end_date > current_date
      order by b.date_initiation limit 1) n on true
    where r.b_house_id in (${sql.join(listingIds)}) and r.deleted_at is null`.execute(exec);
  return new Map(rows.map((r) => [r.room_id, occupancyOf(r)]));
}

export interface OccupancyCounts { total: number; available: number; reserved: number; occupied: number; maintenance: number }

export function countStates(states: OccupancyState[]): OccupancyCounts {
  const c: OccupancyCounts = { total: states.length, available: 0, reserved: 0, occupied: 0, maintenance: 0 };
  for (const s of states) c[s] += 1;
  return c;
}
