/**
 * Tagihan sewa bulanan (rent_invoice, M10) — dibaca oleh penyewa, pemilik, dan admin.
 *
 * Tagihan dibuat & dilunasi oleh trigger database; modul ini hanya membaca dan menyajikan.
 * "Terlambat" dihitung saat dibaca: Unpaid dan jatuh tempo sebelum hari ini (Asia/Jakarta).
 * Pembayaran di server demo adalah SIMULASI — tidak ada uang yang berpindah.
 */
import { sql } from 'kysely';
import { db } from '../../db/database.js';
import type { InvoiceStatus } from '../../db/types.js';
import { notFound } from '../../lib/errors.js';
import type { Account } from '../auth/accounts.repository.js';
import { jakartaToday } from '../booking/booking.service.js';
import { payDemo } from '../payment/payment.service.js';

export function invoiceBase() {
  return db
    .selectFrom('rent_invoice as i')
    .innerJoin('booking as b', 'b.booking_id', 'i.booking_id')
    .innerJoin('room as r', 'r.room_id', 'b.room_id')
    .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
    .innerJoin('customer as c', 'c.cust_id', 'b.cust_id')
    .leftJoin('payment as p', 'p.payment_id', 'i.payment_id')
    .select([
      'i.invoice_id', 'i.booking_id', 'i.period_no', 'i.period_start', 'i.period_end', 'i.due_date',
      'i.rent_amount', 'i.deposit_amount', 'i.amount', 'i.invoice_status', 'i.paid_at', 'i.payment_id',
      'i.commission_rate', 'i.commission_amount',
      'b.booking_status', 'b.rent_duration', 'b.cust_id',
      'r.room_id', 'r.room_number', 'h.b_house_id', 'h.place_name', 'h.owner_id', 'c.cust_name',
      'p.provider', 'p.payment_type',
    ]);
}

type InvoiceQuery = ReturnType<typeof invoiceBase>;
type Row = Awaited<ReturnType<InvoiceQuery['execute']>>[number];

export type InvoiceView = 'customer' | 'owner' | 'admin';

export function presentInvoice(i: Row, view: InvoiceView, today = jakartaToday()) {
  const overdue = i.invoice_status === 'Unpaid' && i.due_date < today;
  return {
    id: i.invoice_id,
    bookingId: i.booking_id,
    period: i.period_no,
    periods: i.rent_duration,
    periodStart: i.period_start,
    periodEnd: i.period_end,
    dueDate: i.due_date,
    rent: i.rent_amount,
    deposit: i.deposit_amount,
    amount: i.amount,
    status: i.invoice_status as InvoiceStatus,
    overdue,
    paidAt: i.paid_at?.toISOString() ?? null,
    paymentId: i.payment_id,
    simulated: i.provider === 'demo',
    method: i.payment_type,
    bookingStatus: i.booking_status,
    listing: { id: i.b_house_id, name: i.place_name },
    room: { id: i.room_id, number: i.room_number },
    // Komisi platform hanya untuk pemilik & admin; tenant tidak perlu melihatnya.
    ...(view !== 'customer' ? {
      tenant: { name: i.cust_name },
      commissionRate: i.commission_rate,
      commission: i.commission_amount,
      net: i.invoice_status === 'Paid' ? i.rent_amount - (i.commission_amount ?? 0) : null,
    } : {}),
  };
}

export type InvoiceFilter = { status?: InvoiceStatus | 'overdue'; bookingId?: string; listingId?: string; from?: string; to?: string };

export function applyInvoiceFilter(q: InvoiceQuery, f: InvoiceFilter, today = jakartaToday()): InvoiceQuery {
  let out = q;
  if (f.status === 'overdue') out = out.where('i.invoice_status', '=', 'Unpaid').where('i.due_date', '<', today);
  else if (f.status) out = out.where('i.invoice_status', '=', f.status);
  if (f.bookingId) out = out.where('i.booking_id', '=', f.bookingId);
  if (f.listingId) out = out.where('h.b_house_id', '=', f.listingId);
  if (f.from) out = out.where('i.due_date', '>=', f.from);
  if (f.to) out = out.where('i.due_date', '<=', f.to);
  return out;
}

const ordered = (q: InvoiceQuery) =>
  q.orderBy(sql`case when i.invoice_status = 'Unpaid' then 0 when i.invoice_status = 'Paid' then 1 else 2 end`)
    .orderBy('i.due_date').orderBy('i.booking_id').orderBy('i.period_no');

export async function listCustomerInvoices(customerId: string, f: InvoiceFilter = {}) {
  const today = jakartaToday();
  const rows = await ordered(applyInvoiceFilter(invoiceBase().where('b.cust_id', '=', customerId), f, today)).execute();
  return rows.map((r) => presentInvoice(r, 'customer', today));
}

export async function listOwnerInvoices(ownerId: string, f: InvoiceFilter = {}) {
  const today = jakartaToday();
  const rows = await ordered(applyInvoiceFilter(invoiceBase().where('h.owner_id', '=', ownerId), f, today)).limit(500).execute();
  return rows.map((r) => presentInvoice(r, 'owner', today));
}

export type AdminInvoiceFilter = InvoiceFilter & { ownerId?: string; customerId?: string; page: number };
export const ADMIN_PAGE_SIZE = 25;

/** Semua tagihan platform untuk admin: tersaring, berhalaman, aktivitas terbaru dulu; beserta total untuk saringan yang sama. */
export async function listAdminInvoices(f: AdminInvoiceFilter) {
  const today = jakartaToday();
  let q = applyInvoiceFilter(invoiceBase(), f, today);
  if (f.ownerId) q = q.where('h.owner_id', '=', f.ownerId);
  if (f.customerId) q = q.where('b.cust_id', '=', f.customerId);
  const [rows, totals] = await Promise.all([
    q.innerJoin('owner as o', 'o.owner_id', 'h.owner_id').select('o.owner_name')
      // Aktivitas terbaru dulu: waktu lunas, atau jatuh tempo bila belum lunas. Tagihan mendatang yang belum lunas paling akhir.
      .orderBy(sql`(i.invoice_status = 'Unpaid' and i.due_date > ${today}::date)`)
      .orderBy(sql`coalesce(i.paid_at, i.due_date::timestamp at time zone 'UTC')`, 'desc')
      .orderBy('i.booking_id').orderBy('i.period_no')
      .limit(ADMIN_PAGE_SIZE).offset((f.page - 1) * ADMIN_PAGE_SIZE).execute(),
    q.clearSelect().select([
      sql<number>`count(*)`.as('count'),
      sql<number>`coalesce(sum(i.amount), 0)`.as('amount'),
      sql<number>`coalesce(sum(i.commission_amount), 0)`.as('commission'),
    ]).executeTakeFirstOrThrow(),
  ]);
  return {
    total: Number(totals.count),
    totals: { amount: Number(totals.amount), commission: Number(totals.commission) },
    transactions: rows.map((r) => ({ ...presentInvoice(r, 'admin', today), owner: { id: r.owner_id, name: r.owner_name }, tenant: { id: r.cust_id, name: r.cust_name } })),
  };
}

export async function payCustomerInvoice(customer: Account, invoiceId: number) {
  const inv = await db.selectFrom('rent_invoice as i').innerJoin('booking as b', 'b.booking_id', 'i.booking_id')
    .select(['i.booking_id']).where('i.invoice_id', '=', invoiceId).where('b.cust_id', '=', customer.id).executeTakeFirst();
  // Tagihan orang lain diperlakukan sama dengan tagihan yang tidak ada.
  if (!inv) throw notFound('Tagihan');
  return payDemo(customer, inv.booking_id, invoiceId);
}

/** Ringkasan untuk dasbor penyewa: sewa berjalan, tagihan, pesan belum dibaca. */
export async function customerDashboard(customerId: string) {
  const today = jakartaToday();
  const [invoices, rental, unread] = await Promise.all([
    listCustomerInvoices(customerId),
    db.selectFrom('booking as b')
      .innerJoin('room as r', 'r.room_id', 'b.room_id')
      .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
      .select(['b.booking_id', 'b.booking_status', 'b.date_initiation', 'b.end_date', 'b.rent_duration', 'b.price_per_month',
        'r.room_id', 'r.room_number', 'h.b_house_id', 'h.place_name', 'h.address', 'h.city', 'h.district'])
      .where('b.cust_id', '=', customerId).where('b.booking_status', 'in', ['Active', 'Confirmed', 'AwaitingPayment'])
      .orderBy(sql`case b.booking_status when 'Active' then 0 when 'Confirmed' then 1 else 2 end`)
      .orderBy('b.date_initiation').limit(1).executeTakeFirst(),
    db.selectFrom('chat_message as m').innerJoin('conversation as cv', 'cv.conversation_id', 'm.conversation_id')
      .select(({ fn }) => fn.countAll<number>().as('n'))
      .where('cv.cust_id', '=', customerId).where('m.sender_type', '=', 'owner')
      .where((eb) => eb.or([eb('cv.customer_last_read_at', 'is', null), eb('m.created_at', '>', eb.ref('cv.customer_last_read_at'))]))
      .executeTakeFirstOrThrow(),
  ]);
  const open = invoices.filter((i) => i.status === 'Unpaid');
  const next = [...open].sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.period - b.period))[0] ?? null;
  return {
    today,
    rental: rental ? {
      bookingId: rental.booking_id,
      status: rental.booking_status,
      startDate: rental.date_initiation,
      endDate: rental.end_date,
      months: rental.rent_duration,
      pricePerMonth: rental.price_per_month,
      listing: { id: rental.b_house_id, name: rental.place_name, address: rental.address, district: rental.district, city: rental.city },
      room: { id: rental.room_id, number: rental.room_number },
    } : null,
    invoices: {
      paid: invoices.filter((i) => i.status === 'Paid').length,
      unpaid: open.length,
      overdue: open.filter((i) => i.overdue).length,
      outstanding: open.reduce((s, i) => s + i.amount, 0),
    },
    nextInvoice: next,
    unreadMessages: Number(unread.n),
  };
}
