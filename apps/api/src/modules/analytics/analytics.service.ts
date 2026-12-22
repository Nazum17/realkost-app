/**
 * Analitik keuangan & okupansi — dipakai dasbor pemilik (lingkup satu pemilik) dan admin (seluruh platform).
 *
 * Semua angka dihitung dari tabel tagihan (rent_invoice), kamar, dan booking; tidak ada angka karangan.
 *  - Uang masuk (collected)   : Σ amount tagihan Paid, menurut tanggal lunas (Asia/Jakarta) dalam periode.
 *  - Pendapatan kotor (gross) : Σ rent_amount tagihan Paid (deposit dipisah karena bukan pendapatan).
 *  - Komisi                   : Σ commission_amount (snapshot saat lunas; NULL bila tarif belum diatur).
 *  - Bersih                   : kotor − komisi. "Laba" tidak dihitung (belum ada pencatatan biaya).
 *  - Piutang                  : tagihan Unpaid saat ini, dipisah "belum jatuh tempo" dan "lewat jatuh tempo".
 */
import { sql, type RawBuilder } from 'kysely';
import { z } from 'zod';
import { db } from '../../db/database.js';
import { AppError } from '../../lib/errors.js';
import { jakartaToday } from '../booking/booking.service.js';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, 'Tanggal tidak valid.');

export const PeriodQuery = z.object({ from: IsoDate.optional(), to: IsoDate.optional() }).strict();

export interface Period { from: string; to: string }

const monthStart = (iso: string, back = 0) => {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return d.toISOString().slice(0, 10);
};

/** Default: awal bulan, 5 bulan lalu, sampai hari ini (6 batang bulanan). Maksimal 24 bulan. */
export function resolvePeriod(q: z.infer<typeof PeriodQuery>, today = jakartaToday()): Period {
  const to = q.to ?? today;
  const from = q.from ?? monthStart(to, 5);
  if (from > to) throw new AppError(400, 'INVALID_PERIOD', 'Tanggal awal harus sebelum tanggal akhir.');
  if (from < monthStart(to, 23)) throw new AppError(400, 'INVALID_PERIOD', 'Rentang maksimal 24 bulan.');
  return { from, to };
}

export function monthsBetween(p: Period): string[] {
  const out: string[] = [];
  let cur = monthStart(p.from);
  while (cur <= p.to) {
    out.push(cur.slice(0, 7));
    const [y, m] = cur.split('-').map(Number) as [number, number];
    cur = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  }
  return out;
}

const n = (v: unknown) => Number(v ?? 0);
const paidDay = sql`(i.paid_at at time zone 'Asia/Jakarta')::date`;

/** Batas kepemilikan: satu pemilik, atau seluruh platform (admin). */
const scope = (ownerId: string | null): RawBuilder<unknown> => (ownerId ? sql`h.owner_id = ${ownerId}` : sql`true`);

const invoiceJoin = sql`rent_invoice i
  join booking b on b.booking_id = i.booking_id
  join room r on r.room_id = b.room_id
  join boardinghouse h on h.b_house_id = r.b_house_id`;

export async function financials(ownerId: string | null, period: Period) {
  const today = jakartaToday();
  const where = scope(ownerId);

  const [money, recv, rooms, monthlyRows, bookingRows, rate] = await Promise.all([
    sql<Record<string, unknown>>`
      select coalesce(sum(i.amount), 0) collected, coalesce(sum(i.rent_amount), 0) gross,
             coalesce(sum(i.deposit_amount), 0) deposits, coalesce(sum(i.commission_amount), 0) commission,
             count(*) filter (where i.commission_rate is null) uncommissioned
      from ${invoiceJoin}
      where ${where} and i.invoice_status = 'Paid' and ${paidDay} between ${period.from}::date and ${period.to}::date`.execute(db),
    sql<Record<string, unknown>>`
      select count(*) filter (where i.due_date >= ${today}::date) unpaid_n,
             coalesce(sum(i.amount) filter (where i.due_date >= ${today}::date), 0) unpaid_amt,
             count(*) filter (where i.due_date < ${today}::date) overdue_n,
             coalesce(sum(i.amount) filter (where i.due_date < ${today}::date), 0) overdue_amt
      from ${invoiceJoin}
      where ${where} and i.invoice_status = 'Unpaid'`.execute(db),
    sql<Record<string, unknown>>`
      select count(*) total,
             count(*) filter (where r.room_status = 'Occupied') occupied,
             count(*) filter (where r.room_status = 'Unavailable') maintenance,
             count(*) filter (where r.room_status = 'Available' and exists (
               select 1 from booking b where b.room_id = r.room_id
               and b.booking_status in ('AwaitingPayment', 'Confirmed') and b.end_date > ${today}::date)) booked,
             count(*) filter (where r.room_status = 'Available') available_raw
      from room r join boardinghouse h on h.b_house_id = r.b_house_id
      where ${where} and r.deleted_at is null and h.deleted_at is null`.execute(db),
    sql<Record<string, unknown>>`
      select to_char(${paidDay}, 'YYYY-MM') as month, coalesce(sum(i.amount), 0) collected, coalesce(sum(i.rent_amount), 0) gross,
             coalesce(sum(i.commission_amount), 0) commission
      from ${invoiceJoin}
      where ${where} and i.invoice_status = 'Paid' and ${paidDay} between ${period.from}::date and ${period.to}::date
      group by 1`.execute(db),
    sql<Record<string, unknown>>`
      select to_char(i.due_date, 'YYYY-MM') as month, coalesce(sum(i.amount), 0) as billed,
             coalesce(sum(i.amount) filter (where i.invoice_status = 'Paid'), 0) as settled, 'billed' as kind
      from ${invoiceJoin}
      where ${where} and i.invoice_status <> 'Void' and i.due_date between ${period.from}::date and ${period.to}::date
      group by 1
      union all
      select to_char((b.created_at at time zone 'Asia/Jakarta')::date, 'YYYY-MM'), count(*), 0, 'bookings'
      from booking b join room r on r.room_id = b.room_id join boardinghouse h on h.b_house_id = r.b_house_id
      where ${where} and (b.created_at at time zone 'Asia/Jakarta')::date between ${period.from}::date and ${period.to}::date
      group by 1`.execute(db),
    sql<{ rate: number | null }>`select realkost_commission_rate() rate`.execute(db),
  ]);

  const m = money.rows[0]!;
  const r = recv.rows[0]!;
  const ro = rooms.rows[0]!;
  const gross = n(m.gross);
  const commission = n(m.commission);
  const commissionRate = rate.rows[0]?.rate == null ? null : Number(rate.rows[0].rate);
  const total = n(ro.total);
  const maintenance = n(ro.maintenance);
  const occupied = n(ro.occupied);
  const booked = n(ro.booked);

  const paidBy = new Map(monthlyRows.rows.map((x) => [String(x.month), x]));
  const billedRows = new Map(bookingRows.rows.filter((x) => x.kind === 'billed').map((x) => [String(x.month), x]));
  const bookingsBy = new Map(bookingRows.rows.filter((x) => x.kind === 'bookings').map((x) => [String(x.month), n(x.billed)]));

  return {
    today,
    period,
    money: {
      collected: n(m.collected),
      gross,
      deposits: n(m.deposits),
      commission,
      net: gross - commission,
      commissionRate,
      commissionConfigured: commissionRate !== null,
      /** Tagihan lunas dalam periode yang tidak dikenai komisi karena tarif belum diatur saat itu. */
      uncommissionedPaid: n(m.uncommissioned),
    },
    receivables: {
      unpaid: { count: n(r.unpaid_n), amount: n(r.unpaid_amt) },
      overdue: { count: n(r.overdue_n), amount: n(r.overdue_amt) },
    },
    rooms: {
      total,
      occupied,
      booked,
      maintenance,
      available: n(ro.available_raw) - booked,
      // Okupansi: kamar terisi dibanding kamar yang bisa disewakan (tanpa kamar dalam perbaikan).
      occupancyRate: total - maintenance > 0 ? Math.round((occupied / (total - maintenance)) * 1000) / 1000 : 0,
    },
    monthly: monthsBetween(period).map((month) => {
      const p = paidBy.get(month);
      const g = n(p?.gross);
      const c = n(p?.commission);
      const b = billedRows.get(month);
      // billed/settled: tagihan menurut bulan jatuh tempo (settled = bagian yang sudah lunas, kapan pun dibayar).
      // collected: uang masuk menurut tanggal bayar.
      return { month, billed: n(b?.billed), settled: n(b?.settled), collected: n(p?.collected), gross: g, commission: c, net: g - c, bookings: bookingsBy.get(month) ?? 0 };
    }),
  };
}

/** Ringkasan per kos untuk pemilik (atau semua kos untuk admin). */
export async function propertyBreakdown(ownerId: string | null, period: Period) {
  const where = scope(ownerId);
  const { rows } = await sql<Record<string, unknown>>`
    select h.b_house_id id, h.place_name name, h.city, h.listing_status status, h.archived_at is not null archived, h.owner_id, o.owner_name,
      (select count(*) from room r where r.b_house_id = h.b_house_id and r.deleted_at is null) rooms,
      (select count(*) from room r where r.b_house_id = h.b_house_id and r.deleted_at is null and r.room_status = 'Occupied') occupied,
      (select count(*) from room r where r.b_house_id = h.b_house_id and r.deleted_at is null and r.room_status = 'Available') available,
      (select coalesce(sum(i.amount), 0) from rent_invoice i join booking b on b.booking_id = i.booking_id join room r on r.room_id = b.room_id
        where r.b_house_id = h.b_house_id and i.invoice_status = 'Paid' and ${paidDay} between ${period.from}::date and ${period.to}::date) collected,
      (select coalesce(sum(i.amount), 0) from rent_invoice i join booking b on b.booking_id = i.booking_id join room r on r.room_id = b.room_id
        where r.b_house_id = h.b_house_id and i.invoice_status = 'Unpaid') outstanding
    from boardinghouse h join owner o on o.owner_id = h.owner_id
    where ${where} and h.deleted_at is null
    order by h.place_name`.execute(db);
  return rows.map((x) => ({
    id: String(x.id), name: String(x.name), city: (x.city as string | null) ?? null, status: String(x.status), archived: x.archived === true, ownerId: String(x.owner_id), ownerName: String(x.owner_name),
    rooms: n(x.rooms), occupied: n(x.occupied), available: n(x.available), collected: n(x.collected), outstanding: n(x.outstanding),
  }));
}

/** Penghuni & calon penghuni pemilik: booking berjalan beserta ringkasan tagihannya. */
export async function ownerTenants(ownerId: string) {
  const today = jakartaToday();
  const { rows } = await sql<Record<string, unknown>>`
    select b.booking_id, b.booking_status, b.date_initiation, b.end_date, b.rent_duration, b.price_per_month,
      c.cust_id, c.cust_name, c.cust_phone_num, r.room_id, r.room_number, h.b_house_id, h.place_name,
      count(i.*) filter (where i.invoice_status = 'Paid') paid,
      count(i.*) filter (where i.invoice_status = 'Unpaid') unpaid,
      count(i.*) filter (where i.invoice_status = 'Unpaid' and i.due_date < ${today}::date) overdue,
      coalesce(sum(i.amount) filter (where i.invoice_status = 'Unpaid'), 0) outstanding,
      min(i.due_date) filter (where i.invoice_status = 'Unpaid') next_due
    from booking b
    join room r on r.room_id = b.room_id
    join boardinghouse h on h.b_house_id = r.b_house_id
    join customer c on c.cust_id = b.cust_id
    left join rent_invoice i on i.booking_id = b.booking_id
    where h.owner_id = ${ownerId} and b.booking_status in ('AwaitingPayment', 'Confirmed', 'Active')
    group by b.booking_id, c.cust_id, r.room_id, h.b_house_id
    order by case b.booking_status when 'Active' then 0 when 'Confirmed' then 1 else 2 end, b.date_initiation`.execute(db);
  return rows.map((x) => ({
    bookingId: String(x.booking_id),
    status: String(x.booking_status),
    startDate: String(x.date_initiation),
    endDate: String(x.end_date),
    months: n(x.rent_duration),
    pricePerMonth: n(x.price_per_month),
    tenant: { id: String(x.cust_id), name: String(x.cust_name), phone: (x.cust_phone_num as string | null) ?? null },
    listing: { id: String(x.b_house_id), name: String(x.place_name) },
    room: { id: String(x.room_id), number: (x.room_number as string | null) ?? null },
    invoices: { paid: n(x.paid), unpaid: n(x.unpaid), overdue: n(x.overdue) },
    outstanding: n(x.outstanding),
    nextDue: x.next_due ? String(x.next_due) : null,
  }));
}
