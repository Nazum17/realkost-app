/**
 * Booking System.
 *
 * Alur: customer mengajukan (Pending) → pemilik menerima (AwaitingPayment, batas bayar 24 jam)
 * atau menolak (Rejected) → pembayaran terverifikasi server (Confirmed) → mulai sewa (Active)
 * → selesai (Completed). Pending yang tidak dijawab 48 jam / AwaitingPayment yang lewat batas
 * menjadi Expired lewat penjadwal.
 *
 * Pencegahan double-booking ada di database: exclusion constraint `booking_no_overlap`
 * (GiST, daterange) untuk status AwaitingPayment/Confirmed/Active. Dua pemilik/permintaan yang
 * bersamaan tidak mungkin sama-sama lolos, apa pun yang terjadi di aplikasi.
 *
 * Harga, tanggal selesai, dan total dihitung trigger dari data kamar — nilai dari klien diabaikan.
 * Riwayat status (booking_event) append-only dan diisi trigger.
 */
import { sql } from 'kysely';
import { actorOf, withActor } from '../../db/actor.js';
import { db } from '../../db/database.js';
import type { BookingStatus } from '../../db/types.js';
import { AppError, notFound } from '../../lib/errors.js';
import { notifyOwner } from './owner-notify.js';
import type { Account } from '../auth/accounts.repository.js';

export const OPEN_STATUSES: BookingStatus[] = ['Pending', 'AwaitingPayment', 'Confirmed', 'Active'];

export interface BookingRequest {
  roomId: string;
  startDate: string;
  months: number;
  note?: string | null;
}

export async function createBooking(customer: Account, input: BookingRequest) {
  if (!customer.emailVerifiedAt) {
    throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Verifikasi email kamu dulu sebelum mengajukan booking.');
  }
  const bookingId = await withActor(actorOf(customer), async (trx) => {
    const dup = await trx.selectFrom('booking').select('booking_id')
      .where('cust_id', '=', customer.id).where('room_id', '=', input.roomId)
      .where('booking_status', 'in', ['Pending', 'AwaitingPayment']).executeTakeFirst();
    if (dup) throw new AppError(409, 'BOOKING_EXISTS', 'Kamu sudah punya pengajuan yang berjalan untuk kamar ini.', { bookingId: dup.booking_id });

    // Tanggal yang sudah terkunci penyewa lain: beri pesan jelas sebelum pemilik sempat menerima.
    const clash = await trx.selectFrom('booking').select('booking_id')
      .where('room_id', '=', input.roomId)
      .where('booking_status', 'in', ['AwaitingPayment', 'Confirmed', 'Active'])
      .where(sql<boolean>`daterange(date_initiation, end_date, '[)') && daterange(${input.startDate}::date, (${input.startDate}::date + ${input.months} * interval '1 month')::date, '[)')`)
      .executeTakeFirst();
    if (clash) throw new AppError(409, 'BOOKING_CONFLICT', 'Kamar sudah dipesan untuk tanggal tersebut. Pilih tanggal mulai lain.');

    const row = await trx.insertInto('booking').values({
      room_id: input.roomId,
      cust_id: customer.id,
      booking_status: 'Pending',
      date_initiation: input.startDate,
      rent_duration: input.months,
      request_note: input.note ?? null,
    }).returning('booking_id').executeTakeFirstOrThrow();
    return row.booking_id;
  });
  // Setelah commit: beri tahu pemilik (best-effort, tidak pernah melempar).
  await notifyOwner('owner_booking_request', bookingId);
  return bookingId;
}

export async function cancelBooking(customer: Account, bookingId: string, reason: string | null) {
  await withActor(actorOf(customer), async (trx) => {
    const b = await trx.selectFrom('booking').select(['booking_status'])
      .where('booking_id', '=', bookingId).where('cust_id', '=', customer.id).forUpdate().executeTakeFirst();
    if (!b) throw notFound('Booking');
    if (b.booking_status !== 'Pending' && b.booking_status !== 'AwaitingPayment') {
      throw new AppError(409, 'INVALID_STATUS', b.booking_status === 'Confirmed' || b.booking_status === 'Active'
        ? 'Booking yang sudah dibayar belum bisa dibatalkan sendiri: kebijakan pembatalan & refund belum aktif. Hubungi tim RealKost.'
        : 'Booking ini sudah tidak bisa dibatalkan.');
    }
    await trx.updateTable('booking').set({ booking_status: 'Cancelled', cancel_reason: reason ?? 'Dibatalkan oleh penyewa.' })
      .where('booking_id', '=', bookingId).execute();
    // Tagihan yang belum dibayar ikut ditutup.
    await trx.updateTable('payment').set({ payment_status: 'Cancelled' })
      .where('booking_id', '=', bookingId).where('payment_status', '=', 'Unpaid').where('provider', '<>', 'legacy').execute();
  });
}

export async function decideBooking(owner: Account, bookingId: string, decision: 'accept' | 'reject', reason: string | null) {
  await withActor(actorOf(owner), async (trx) => {
    const b = await trx.selectFrom('booking as b')
      .innerJoin('room as r', 'r.room_id', 'b.room_id')
      .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
      .select(['b.booking_status', 'b.date_initiation'])
      .where('b.booking_id', '=', bookingId).where('h.owner_id', '=', owner.id)
      .forUpdate('b').executeTakeFirst();
    if (!b) throw notFound('Booking');
    if (b.booking_status !== 'Pending') {
      throw new AppError(409, 'INVALID_STATUS', 'Permintaan ini sudah diproses atau kedaluwarsa. Muat ulang halaman.');
    }
    if (decision === 'accept') {
      // 23P01 (exclusion) bila tanggal bertabrakan dengan booking lain yang sudah diterima → 409.
      await trx.updateTable('booking').set({ booking_status: 'AwaitingPayment' }).where('booking_id', '=', bookingId).execute();
    } else {
      await trx.updateTable('booking').set({ booking_status: 'Rejected', decision_note: reason }).where('booking_id', '=', bookingId).execute();
    }
  });
}

// ---------------------------------------------------------------- query

function bookingBase() {
  return db
    .selectFrom('booking as b')
    .innerJoin('room as r', 'r.room_id', 'b.room_id')
    .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
    .innerJoin('customer as c', 'c.cust_id', 'b.cust_id')
    .select([
      'b.booking_id', 'b.booking_date', 'b.date_initiation', 'b.end_date', 'b.rent_duration', 'b.booking_status',
      'b.total_price', 'b.price_per_month', 'b.request_note', 'b.decision_note', 'b.cancel_reason', 'b.decided_at',
      'b.payment_due_at', 'b.cancelled_at', 'b.status_changed_at', 'b.created_at',
      'r.room_id', 'r.room_number', 'h.b_house_id', 'h.place_name', 'h.address', 'h.district', 'h.city', 'h.owner_id',
      'c.cust_name', 'c.cust_phone_num',
      (eb) => eb.selectFrom('payment as p').whereRef('p.booking_id', '=', 'b.booking_id')
        .select(sql<PaymentJson>`json_build_object('id', p.payment_id, 'status', p.payment_status, 'provider', p.provider,
          'method', coalesce(p.payment_type, p.payment_method), 'paidAt', p.paid_at, 'date', p.payment_date,
          'total', p.payment_total, 'expiresAt', p.expires_at)`.as('pay'))
        .orderBy('p.created_at', 'desc').orderBy('p.payment_id', 'desc').limit(1).as('payment'),
      (eb) => eb.selectFrom('customerreview as cr').whereRef('cr.booking_id', '=', 'b.booking_id')
        .where('cr.deleted_at', 'is', null).select('cr.review_id').limit(1).as('review_id'),
    ]);
}

interface PaymentJson {
  id: string;
  status: string;
  provider: string;
  method: string | null;
  paidAt: string | null;
  date: string | null;
  total: number;
  expiresAt: string | null;
}

type Row = Awaited<ReturnType<ReturnType<typeof bookingBase>['execute']>>[number];

const iso = (d: Date | null) => d?.toISOString() ?? null;

/** 'YYYY-MM-DD' hari ini di Asia/Jakarta (UTC+7, tanpa DST). */
export const jakartaToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

function present(b: Row, viewer: 'customer' | 'owner') {
  // Tanggal kalender di zona Asia/Jakarta (sama dengan timezone database), bukan UTC.
  const today = jakartaToday();
  return {
    id: b.booking_id,
    status: b.booking_status,
    bookedAt: b.booking_date,
    createdAt: iso(b.created_at),
    startDate: b.date_initiation,
    endDate: b.end_date,
    months: b.rent_duration,
    pricePerMonth: b.price_per_month,
    totalPrice: b.total_price,
    requestNote: b.request_note,
    decisionNote: b.decision_note,
    cancelReason: b.cancel_reason,
    decidedAt: iso(b.decided_at),
    paymentDueAt: iso(b.payment_due_at),
    cancelledAt: iso(b.cancelled_at),
    statusChangedAt: iso(b.status_changed_at),
    listing: { id: b.b_house_id, name: b.place_name, address: b.address, district: b.district, city: b.city },
    room: { id: b.room_id, number: b.room_number },
    roomNumber: b.room_number,
    payment: b.payment,
    paymentStatus: b.payment?.status ?? null,
    // Data penyewa hanya untuk pemilik: nama & kontak. Email/KTP tidak dikirim.
    ...(viewer === 'owner' ? { tenant: { name: b.cust_name, phone: b.cust_phone_num } } : {}),
    reviewId: b.review_id,
    canReview: viewer === 'customer' && b.booking_status === 'Completed' && !b.review_id && b.end_date <= today,
  };
}

export async function listCustomerBookings(customerId: string) {
  const rows = await bookingBase().where('b.cust_id', '=', customerId).orderBy('b.created_at', 'desc').orderBy('b.booking_id', 'desc').execute();
  return rows.map((r) => present(r, 'customer'));
}

export async function listOwnerBookings(ownerId: string, status?: BookingStatus | 'open') {
  let q = bookingBase().where('h.owner_id', '=', ownerId);
  if (status === 'open') q = q.where('b.booking_status', 'in', OPEN_STATUSES);
  else if (status) q = q.where('b.booking_status', '=', status);
  const rows = await q
    // Permintaan baru di atas, lalu yang terbaru.
    .orderBy(sql`case when b.booking_status = 'Pending' then 0 else 1 end`)
    .orderBy('b.created_at', 'desc').orderBy('b.booking_id', 'desc')
    .execute();
  return rows.map((r) => present(r, 'owner'));
}

async function events(bookingId: string) {
  const rows = await db.selectFrom('booking_event').select(['event_id', 'from_status', 'to_status', 'actor_type', 'note', 'created_at'])
    .where('booking_id', '=', bookingId).orderBy('created_at').orderBy('event_id').execute();
  return rows.map((e) => ({ id: e.event_id, from: e.from_status, to: e.to_status, by: e.actor_type, note: e.note === 'legacy_import' ? null : e.note, at: e.created_at.toISOString() }));
}

export async function getCustomerBooking(customerId: string, bookingId: string) {
  const row = await bookingBase().where('b.cust_id', '=', customerId).where('b.booking_id', '=', bookingId).executeTakeFirst();
  // Booking milik orang lain diperlakukan sama dengan booking yang tidak ada.
  if (!row) throw notFound('Booking');
  return { ...present(row, 'customer'), events: await events(bookingId) };
}

export async function getOwnerBooking(ownerId: string, bookingId: string) {
  const row = await bookingBase().where('h.owner_id', '=', ownerId).where('b.booking_id', '=', bookingId).executeTakeFirst();
  if (!row) throw notFound('Booking');
  return { ...present(row, 'owner'), events: await events(bookingId) };
}
