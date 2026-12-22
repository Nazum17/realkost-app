/**
 * Pengaduan penghuni (M11).
 *  - Penyewa : membuat pengaduan untuk sewa Aktif miliknya, menanggapi, membuka lagi, atau menutup.
 *  - Pemilik : menanggapi, memproses, menetapkan tanggal tindak lanjut, menyelesaikan.
 *  - Admin   : memantau semua pengaduan dan menambah catatan mediasi.
 * Aturan status dan pihak yang berhak dijaga trigger database; modul ini menyaring akses (404 untuk yang bukan pihaknya).
 */
import { sql } from 'kysely';
import { z } from 'zod';
import { actorOf, withActor } from '../../db/actor.js';
import { db } from '../../db/database.js';
import type { ComplaintStatus } from '../../db/types.js';
import { AppError, notFound } from '../../lib/errors.js';
import type { Account } from '../auth/accounts.repository.js';
import { jakartaToday } from '../booking/booking.service.js';

export type Side = 'customer' | 'owner' | 'admin';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD.');
const Message = z.string().trim().min(1, 'Tanggapan tidak boleh kosong.').max(2000, 'Tanggapan maksimal 2000 karakter.');
const STATUSES = ['Open', 'InProgress', 'Resolved', 'Closed'] as const;

export const CreateBody = z.object({
  bookingId: z.string().regex(/^[0-9]{1,10}$/, 'Sewa tidak valid.'),
  category: z.enum(['facility', 'cleanliness', 'security', 'utility', 'internet', 'noise', 'other']),
  title: z.string().trim().min(5, 'Judul minimal 5 karakter.').max(120, 'Judul maksimal 120 karakter.'),
  description: z.string().trim().min(10, 'Ceritakan masalahnya minimal 10 karakter.').max(3000, 'Maksimal 3000 karakter.'),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
}).strict();

const nonEmpty = (v: Record<string, unknown>) => Object.values(v).some((x) => x !== undefined);
export const UpdateBody: Record<Side, z.ZodType<{ message?: string; status?: ComplaintStatus; followUpDate?: string | null }>> = {
  customer: z.object({ message: Message.optional(), status: z.enum(['Open', 'Closed']).optional() }).strict()
    .refine(nonEmpty, 'Tulis tanggapan atau pilih tindakan.'),
  owner: z.object({ message: Message.optional(), status: z.enum(['InProgress', 'Resolved']).optional(), followUpDate: IsoDate.nullable().optional() }).strict()
    .refine(nonEmpty, 'Tulis tanggapan, ubah status, atau atur tanggal tindak lanjut.'),
  admin: z.object({ message: Message.optional(), status: z.enum(STATUSES).optional(), followUpDate: IsoDate.nullable().optional() }).strict()
    .refine(nonEmpty, 'Tulis catatan atau ubah status.'),
};

export const ListQuery = z.object({
  status: z.enum([...STATUSES, 'active', 'followUpOverdue']).optional(),
  listingId: z.string().regex(/^[0-9]{1,10}$/).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
}).strict();
const PAGE_SIZE = 50;

function base() {
  return db.selectFrom('complaint as c')
    .innerJoin('booking as b', 'b.booking_id', 'c.booking_id')
    .innerJoin('room as r', 'r.room_id', 'b.room_id')
    .innerJoin('boardinghouse as h', 'h.b_house_id', 'c.b_house_id')
    .innerJoin('customer as cu', 'cu.cust_id', 'c.cust_id')
    .innerJoin('owner as o', 'o.owner_id', 'c.owner_id')
    .select([
      'c.complaint_id', 'c.booking_id', 'c.category', 'c.title', 'c.description', 'c.priority', 'c.complaint_status',
      'c.follow_up_date', 'c.resolved_at', 'c.closed_at', 'c.created_at', 'c.updated_at',
      'h.b_house_id', 'h.place_name', 'r.room_number', 'cu.cust_id', 'cu.cust_name', 'o.owner_id', 'o.owner_name',
      (eb) => eb.selectFrom('complaint_update as u').whereRef('u.complaint_id', '=', 'c.complaint_id')
        .select((s) => s.fn.max('u.created_at').as('m')).as('last_update_at'),
      (eb) => eb.selectFrom('complaint_update as u').whereRef('u.complaint_id', '=', 'c.complaint_id')
        .select((s) => s.fn.countAll<number>().as('n')).as('update_count'),
    ]);
}

function scoped<T extends ReturnType<typeof base>>(q: T, side: Side, accountId: string): T {
  if (side === 'customer') return q.where('c.cust_id', '=', accountId) as T;
  if (side === 'owner') return q.where('c.owner_id', '=', accountId) as T;
  return q;
}

const isActive = (s: ComplaintStatus) => s === 'Open' || s === 'InProgress';

function present(r: Awaited<ReturnType<ReturnType<typeof base>['execute']>>[number], side: Side, today: string) {
  const status = r.complaint_status;
  return {
    id: Number(r.complaint_id),
    bookingId: r.booking_id,
    listing: { id: r.b_house_id, name: r.place_name },
    room: { number: r.room_number },
    // Kontak tidak dikirim; nama cukup untuk saling mengenali.
    tenant: { ...(side !== 'customer' && { id: r.cust_id }), name: r.cust_name },
    owner: { ...(side === 'admin' && { id: r.owner_id }), name: r.owner_name },
    category: r.category,
    title: r.title,
    description: r.description,
    priority: r.priority,
    status,
    followUpDate: r.follow_up_date,
    followUpOverdue: isActive(status) && r.follow_up_date !== null && r.follow_up_date < today,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    lastUpdateAt: r.last_update_at ? new Date(r.last_update_at as unknown as string).toISOString() : null,
    updateCount: Number(r.update_count ?? 0),
    resolvedAt: r.resolved_at?.toISOString() ?? null,
    closedAt: r.closed_at?.toISOString() ?? null,
  };
}

export async function listComplaints(side: Side, accountId: string, query: z.infer<typeof ListQuery>) {
  const today = jakartaToday();
  let q = scoped(base(), side, accountId);
  if (query.listingId) q = q.where('c.b_house_id', '=', query.listingId);
  if (query.status === 'active') q = q.where('c.complaint_status', 'in', ['Open', 'InProgress']);
  else if (query.status === 'followUpOverdue') q = q.where('c.complaint_status', 'in', ['Open', 'InProgress']).where('c.follow_up_date', '<', today);
  else if (query.status) q = q.where('c.complaint_status', '=', query.status);
  const rows = await q
    // Yang masih perlu ditangani di atas, lalu yang terbaru.
    .orderBy(sql`case when c.complaint_status in ('Open', 'InProgress') then 0 else 1 end`)
    .orderBy(sql`case c.priority when 'high' then 0 when 'normal' then 1 else 2 end`)
    .orderBy('c.created_at', 'desc')
    .limit(PAGE_SIZE).offset((query.page - 1) * PAGE_SIZE)
    .execute();

  const sum = await sql<Record<string, number>>`
    select count(*) filter (where c.complaint_status = 'Open') open,
           count(*) filter (where c.complaint_status = 'InProgress') in_progress,
           count(*) filter (where c.complaint_status = 'Resolved') resolved,
           count(*) filter (where c.complaint_status = 'Closed') closed,
           count(*) filter (where c.complaint_status in ('Open', 'InProgress') and c.follow_up_date < ${today}::date) overdue,
           count(*) total
    from complaint c
    where ${side === 'customer' ? sql`c.cust_id = ${accountId}` : side === 'owner' ? sql`c.owner_id = ${accountId}` : sql`true`}`.execute(db);
  const s = sum.rows[0] ?? {};
  return {
    page: query.page,
    summary: {
      open: Number(s.open ?? 0), inProgress: Number(s.in_progress ?? 0), resolved: Number(s.resolved ?? 0),
      closed: Number(s.closed ?? 0), followUpOverdue: Number(s.overdue ?? 0), total: Number(s.total ?? 0),
    },
    complaints: rows.map((r) => present(r, side, today)),
  };
}

async function findScoped(side: Side, accountId: string, id: number) {
  const row = await scoped(base(), side, accountId).where('c.complaint_id', '=', id).executeTakeFirst();
  if (!row) throw notFound('Pengaduan');
  return row;
}

export async function getComplaint(side: Side, accountId: string, id: number) {
  const row = await findScoped(side, accountId, id);
  const updates = await db.selectFrom('complaint_update as u')
    .select([
      'u.update_id', 'u.author_type', 'u.message', 'u.status_from', 'u.status_to', 'u.follow_up_date', 'u.created_at',
      sql<string | null>`case u.author_type
        when 'customer' then (select cust_name from customer where cust_id = u.author_id)
        when 'owner' then (select owner_name from owner where owner_id = u.author_id)
        when 'admin' then 'Admin RealKost' else 'Sistem' end`.as('author_name'),
    ])
    .where('u.complaint_id', '=', id).orderBy('u.update_id').execute();
  return {
    complaint: present(row, side, jakartaToday()),
    updates: updates.map((u) => ({
      id: Number(u.update_id),
      author: u.author_type,
      authorName: u.author_name,
      mine: u.author_type === side,
      message: u.message,
      statusFrom: u.status_from,
      statusTo: u.status_to,
      followUpDate: u.follow_up_date,
      createdAt: u.created_at.toISOString(),
    })),
  };
}

export async function createComplaint(me: Account, body: z.infer<typeof CreateBody>) {
  const booking = await db.selectFrom('booking').select(['booking_id', 'booking_status'])
    .where('booking_id', '=', body.bookingId).where('cust_id', '=', me.id).executeTakeFirst();
  if (!booking) throw notFound('Sewa');
  if (booking.booking_status !== 'Active') {
    throw new AppError(409, 'BOOKING_NOT_ACTIVE', 'Pengaduan hanya bisa dibuat untuk sewa yang sedang berjalan.');
  }
  const id = await withActor(actorOf(me), async (trx) => {
    const r = await trx.insertInto('complaint').values({
      booking_id: body.bookingId, category: body.category, title: body.title, description: body.description, priority: body.priority,
    }).returning('complaint_id').executeTakeFirstOrThrow();
    return Number(r.complaint_id);
  });
  return (await getComplaint('customer', me.id, id)).complaint;
}

export async function addUpdate(side: Side, me: Account, id: number, body: { message?: string; status?: ComplaintStatus; followUpDate?: string | null }) {
  const current = await findScoped(side, me.id, id);
  if (current.complaint_status === 'Closed') throw new AppError(409, 'COMPLAINT_CLOSED', 'Pengaduan ini sudah ditutup.');
  const statusChange = body.status !== undefined && body.status !== current.complaint_status ? body.status : undefined;
  const followChange = body.followUpDate !== undefined && body.followUpDate !== current.follow_up_date;
  if (!body.message && !statusChange && !followChange) {
    throw new AppError(400, 'NO_CHANGE', 'Tidak ada perubahan. Tulis tanggapan atau pilih tindakan lain.');
  }
  await withActor(actorOf(me), async (trx) => {
    if (statusChange || followChange) {
      await trx.updateTable('complaint').set({
        ...(statusChange && { complaint_status: statusChange }),
        ...(followChange && { follow_up_date: body.followUpDate ?? null }),
      }).where('complaint_id', '=', id).execute();
    }
    await trx.insertInto('complaint_update').values({
      complaint_id: id,
      message: body.message ?? null,
      status_from: statusChange ? current.complaint_status : null,
      status_to: statusChange ?? null,
      follow_up_date: followChange ? (body.followUpDate ?? null) : null,
    }).execute();
  });
  return getComplaint(side, me.id, id);
}
