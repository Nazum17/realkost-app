/**
 * Dasbor Super Admin: analitik platform, kelola akun pemilik/penyewa, transaksi, dan pengaturan komisi.
 *  - Moderator  : boleh melihat; email disamarkan, nomor HP disembunyikan.
 *  - Super Admin: boleh membuat, mengubah, menghapus (tanpa riwayat) akun, dan mengatur komisi.
 * Persentase komisi TIDAK pernah diisi aplikasi; nilainya null ("belum diatur") sampai Super Admin mengaturnya.
 */
import { Router, type Request } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { db } from '../../db/database.js';
import { actorOf, recordAudit, withActor } from '../../db/actor.js';
import { randomToken } from '../../lib/crypto.js';
import { AppError, notFound } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { isEmailTaken, isRaisedException } from '../../lib/pg-errors.js';
import { currentAccount, requireAdmin } from '../../middleware/auth.js';
import { financials, PeriodQuery, propertyBreakdown, resolvePeriod } from '../analytics/analytics.service.js';
import { complaintRouter } from '../complaint/complaint.routes.js';
import { createPublicAccount, findAccount, updateAccount } from '../auth/accounts.repository.js';
import { EmailSchema, NameSchema, PhoneSchema } from '../auth/auth.schema.js';
import { sendAccountInvite } from '../auth/auth.service.js';
import { revokeAllSessions } from '../auth/sessions.js';
import { jakartaToday } from '../booking/booking.service.js';
import { ADMIN_PAGE_SIZE, listAdminInvoices } from '../invoice/invoice.service.js';
import { maskEmail } from './admin.routes.js';

export const adminOpsRouter = Router();
adminOpsRouter.use(requireAdmin('super_admin', 'moderator'));
adminOpsRouter.use('/complaints', complaintRouter('admin'));

const IdParam = z.string().regex(/^[0-9]{1,10}$/);
const UserType = z.enum(['customer', 'owner']);

async function audit(req: Request, action: string, target: Record<string, unknown> & { id: string; type: string }) {
  const me = currentAccount(req);
  req.log.info({ audit: true, action, actor: { id: me.id, role: me.role }, target }, `admin:${action}`);
  const { id, type, ...details } = target;
  await withActor(actorOf(me), (trx) => recordAudit(trx, action, { type, id }, details));
}

function userParams(req: Request) {
  const type = UserType.safeParse(req.params.type);
  const id = IdParam.safeParse(req.params.id);
  if (!type.success || !id.success) throw notFound('Pengguna');
  return { type: type.data, id: id.data };
}

// ---------------------------------------------------------------- analitik platform

adminOpsRouter.get('/analytics', async (req, res) => {
  const period = resolvePeriod(PeriodQuery.parse(req.query));
  const [fin, properties] = await Promise.all([financials(null, period), propertyBreakdown(null, period)]);
  res.set('Cache-Control', 'no-store');
  res.json({ ...fin, properties });
});

// ---------------------------------------------------------------- akun pemilik & penyewa

adminOpsRouter.get('/users/:type/:id', async (req, res) => {
  const { type, id } = userParams(req);
  const isSuper = currentAccount(req).role === 'super_admin';
  const a = await findAccount(type, id);
  if (!a || a.deletedAt) throw notFound('Pengguna');
  const today = jakartaToday();
  const sec = type === 'owner'
    ? await db.selectFrom('owner').select(['last_login_at', 'password_changed_at', 'suspension_reason']).where('owner_id', '=', id).executeTakeFirstOrThrow()
    : await db.selectFrom('customer').select(['last_login_at', 'password_changed_at', 'suspension_reason']).where('cust_id', '=', id).executeTakeFirstOrThrow();

  const user = {
    type, id: a.id, name: a.name,
    email: isSuper ? a.email : maskEmail(a.email),
    phone: isSuper ? a.phone : null,
    status: a.status,
    emailVerified: a.emailVerifiedAt !== null,
    // Akun buatan admin yang undangannya belum dipakai: password belum pernah dibuat & email belum terverifikasi.
    invitationPending: sec.password_changed_at === null && a.emailVerifiedAt === null,
    suspensionReason: isSuper ? sec.suspension_reason : null,
    createdAt: a.createdAt.toISOString(),
    lastLoginAt: sec.last_login_at?.toISOString() ?? null,
  };

  if (type === 'owner') {
    const listings = await db.selectFrom('boardinghouse as h')
      .leftJoin('room as r', (j) => j.onRef('r.b_house_id', '=', 'h.b_house_id').on('r.deleted_at', 'is', null))
      .select([
        'h.b_house_id as id', 'h.place_name as name', 'h.city', 'h.listing_status as status',
        sql<number>`count(r.room_id)`.as('rooms'),
        sql<number>`count(r.room_id) filter (where r.room_status = 'Occupied')`.as('occupied'),
      ])
      .where('h.owner_id', '=', id).where('h.deleted_at', 'is', null)
      .groupBy('h.b_house_id').orderBy('h.b_house_id').execute();
    const money = await sql<{ collected: number; outstanding: number }>`
      select coalesce(sum(i.amount) filter (where i.invoice_status = 'Paid'), 0) collected,
             coalesce(sum(i.amount) filter (where i.invoice_status = 'Unpaid'), 0) outstanding
      from rent_invoice i join booking b on b.booking_id = i.booking_id join room r on r.room_id = b.room_id
      join boardinghouse h on h.b_house_id = r.b_house_id where h.owner_id = ${id}`.execute(db);
    res.set('Cache-Control', 'no-store');
    res.json({
      user,
      listings: listings.map((l) => ({ ...l, rooms: Number(l.rooms), occupied: Number(l.occupied) })),
      money: { collected: Number(money.rows[0]?.collected ?? 0), outstanding: Number(money.rows[0]?.outstanding ?? 0) },
    });
    return;
  }

  const bookings = await db.selectFrom('booking as b')
    .innerJoin('room as r', 'r.room_id', 'b.room_id')
    .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
    .select([
      'b.booking_id as id', 'b.booking_status as status', 'b.date_initiation as startDate', 'b.end_date as endDate',
      'b.rent_duration as months', 'b.total_price as total', 'h.place_name as listingName', 'r.room_number as roomNumber',
    ])
    .where('b.cust_id', '=', id).orderBy('b.created_at', 'desc').limit(20).execute();
  const inv = await sql<{ unpaid: number; overdue: number; paid: number }>`
    select coalesce(sum(i.amount) filter (where i.invoice_status = 'Unpaid'), 0) unpaid,
           coalesce(sum(i.amount) filter (where i.invoice_status = 'Unpaid' and i.due_date < ${today}::date), 0) overdue,
           coalesce(sum(i.amount) filter (where i.invoice_status = 'Paid'), 0) paid
    from rent_invoice i join booking b on b.booking_id = i.booking_id where b.cust_id = ${id}`.execute(db);
  res.set('Cache-Control', 'no-store');
  res.json({
    user,
    bookings,
    invoices: { paid: Number(inv.rows[0]?.paid ?? 0), unpaid: Number(inv.rows[0]?.unpaid ?? 0), overdue: Number(inv.rows[0]?.overdue ?? 0) },
  });
});

const CreateUserBody = z.object({ name: NameSchema, email: EmailSchema, phone: PhoneSchema }).strict();

adminOpsRouter.post('/users/:type', requireAdmin('super_admin'), async (req, res) => {
  const type = UserType.safeParse(req.params.type);
  if (!type.success) throw notFound('Jenis akun');
  const input = CreateUserBody.parse(req.body);
  // Tidak ada password bawaan: hash acak yang tidak diketahui siapa pun, lalu undangan membuat password.
  const unusable = await hashPassword(randomToken(48));
  let id: string;
  try {
    id = await withActor(actorOf(currentAccount(req)), (trx) => createPublicAccount({
      type: type.data, email: input.email, name: input.name, phone: input.phone ?? null, passwordHash: unusable, gender: null,
    }, trx));
  } catch (err) {
    if (isEmailTaken(err)) throw new AppError(409, 'EMAIL_TAKEN', 'Email ini sudah dipakai akun lain.');
    throw err;
  }
  await sendAccountInvite(type.data, id, input.email, input.name);
  await audit(req, 'user.create', { type: type.data, id });
  res.status(201).json({ type: type.data, id, name: input.name, email: input.email, invitationPending: true });
});

const UpdateUserBody = z.object({ name: NameSchema.optional(), phone: PhoneSchema }).strict()
  .refine((v) => v.name !== undefined || v.phone !== undefined, 'Tidak ada perubahan.');

adminOpsRouter.patch('/users/:type/:id', requireAdmin('super_admin'), async (req, res) => {
  const { type, id } = userParams(req);
  const body = UpdateUserBody.parse(req.body);
  const a = await findAccount(type, id);
  if (!a || a.deletedAt) throw notFound('Pengguna');
  await withActor(actorOf(currentAccount(req)), (trx) => updateAccount(type, id, {
    ...(body.name !== undefined && { name: body.name }),
    ...(body.phone !== undefined && { phone: body.phone }),
  }, trx));
  // Nomor HP disamarkan di audit (cukup 3 digit terakhir untuk penelusuran).
  const maskPhone = (v: string | null | undefined) => (v ? `•••${v.slice(-3)}` : null);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  if (body.name !== undefined && body.name !== a.name) changes.name = { from: a.name, to: body.name };
  if (body.phone !== undefined && (body.phone ?? null) !== (a.phone ?? null)) changes.phone = { from: maskPhone(a.phone), to: maskPhone(body.phone) };
  await audit(req, 'user.update', { type, id, fields: Object.keys(body), changes });
  res.json({ type, id, ...body });
});

/**
 * Hapus (soft delete) hanya untuk akun tanpa riwayat. Akun yang punya kos atau pesanan dipertahankan
 * demi riwayat transaksi; untuk itu admin menonaktifkan (tangguhkan) akunnya.
 */
adminOpsRouter.delete('/users/:type/:id', requireAdmin('super_admin'), async (req, res) => {
  const { type, id } = userParams(req);
  const a = await findAccount(type, id);
  if (!a || a.deletedAt) throw notFound('Pengguna');
  const history = type === 'owner'
    ? await db.selectFrom('boardinghouse').select('b_house_id').where('owner_id', '=', id).limit(1).executeTakeFirst()
    : await db.selectFrom('booking').select('booking_id').where('cust_id', '=', id).limit(1).executeTakeFirst();
  if (history) {
    throw new AppError(409, 'HAS_HISTORY', type === 'owner'
      ? 'Pemilik ini punya kos, jadi datanya disimpan. Nonaktifkan akunnya saja.'
      : 'Penyewa ini punya riwayat pesanan, jadi datanya disimpan. Nonaktifkan akunnya saja.');
  }
  await withActor(actorOf(currentAccount(req)), async (trx) => {
    if (type === 'owner') await trx.updateTable('owner').set({ deleted_at: new Date() }).where('owner_id', '=', id).execute();
    else await trx.updateTable('customer').set({ deleted_at: new Date() }).where('cust_id', '=', id).execute();
  });
  await revokeAllSessions(type, id, 'admin');
  await audit(req, 'user.delete', { type, id });
  res.json({ type, id, deleted: true });
});

// ---------------------------------------------------------------- transaksi (tagihan & pembayaran)

const TransactionsQuery = z.object({
  status: z.enum(['Unpaid', 'Paid', 'Void', 'overdue']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ownerId: IdParam.optional(),
  customerId: IdParam.optional(),
  listingId: IdParam.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
}).strict();

adminOpsRouter.get('/transactions', async (req, res) => {
  const f = TransactionsQuery.parse(req.query);
  const result = await listAdminInvoices(f);
  res.set('Cache-Control', 'no-store');
  res.json({ page: f.page, pageSize: ADMIN_PAGE_SIZE, ...result });
});

// ---------------------------------------------------------------- pengaturan komisi

async function readCommission() {
  const row = await db.selectFrom('platform_setting as s')
    .leftJoin('admin as a', 'a.admin_id', 's.updated_by')
    .select(['s.setting_value', 's.updated_at', 's.updated_by', 'a.admin_name'])
    .where('s.setting_key', '=', 'commission_rate_percent').executeTakeFirst();
  const v = row?.setting_value;
  const rate = typeof v === 'number' ? v : null;
  return {
    rate,
    configured: rate !== null,
    updatedAt: row?.updated_by ? row.updated_at.toISOString() : null,
    updatedBy: row?.updated_by ? (row.admin_name ?? `Admin ${row.updated_by}`) : null,
  };
}

adminOpsRouter.get('/settings/commission', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await readCommission());
});

const CommissionBody = z.object({
  rate: z.number().min(0, 'Minimal 0%.').max(50, 'Maksimal 50%.')
    .refine((v) => Math.round(v * 100) === v * 100, 'Maksimal dua angka di belakang koma.')
    .nullable(),
}).strict();

adminOpsRouter.put('/settings/commission', requireAdmin('super_admin'), async (req, res) => {
  const me = currentAccount(req);
  const { rate } = CommissionBody.parse(req.body);
  const before = (await readCommission()).rate;
  try {
    await withActor(actorOf(me), (trx) => trx.updateTable('platform_setting')
      .set({ setting_value: JSON.stringify(rate), updated_by: me.id })
      .where('setting_key', '=', 'commission_rate_percent').execute());
  } catch (err) {
    if (isRaisedException(err)) throw new AppError(400, 'INVALID_RATE', 'Persentase komisi harus angka 0–50.');
    throw err;
  }
  await audit(req, 'settings.commission', { type: 'platform_setting', id: 'commission_rate_percent', rate,
    changes: { commission_rate_percent: { from: before, to: rate } } });
  res.json(await readCommission());
});
