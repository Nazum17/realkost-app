/**
 * Panel admin.
 *  - Moderator  : statistik & daftar pengguna (email disamarkan, tanpa nomor HP).
 *  - Super Admin: semua di atas + tangguhkan/aktifkan akun, kelola akun admin.
 * Aksi admin dicatat ke tabel audit_log (append-only, M05) dan log terstruktur.
 */
import { Router, type Request } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { db } from '../../db/database.js';
import { actorOf, recordAudit, withActor } from '../../db/actor.js';
import type { AccountType } from '../../db/types.js';
import { AppError, notFound } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { isEmailTaken, isRaisedException } from '../../lib/pg-errors.js';
import { randomToken } from '../../lib/crypto.js';
import { currentAccount, requireAdmin } from '../../middleware/auth.js';
import { createAdmin, findAccount, updateAccount } from '../auth/accounts.repository.js';
import { EmailSchema } from '../auth/auth.schema.js';
import { sendAdminInvite } from '../auth/auth.service.js';
import { revokeAllSessions } from '../auth/sessions.js';

export const adminRouter = Router();
adminRouter.use(requireAdmin('super_admin', 'moderator'));

const IdParam = z.string().regex(/^[0-9]{1,10}$/);

async function audit(req: Request, action: string, target: Record<string, unknown> & { id: string; type?: string }) {
  const me = currentAccount(req);
  req.log.info({ audit: true, action, actor: { id: me.id, role: me.role }, target }, `admin:${action}`);
  const { id, type, ...details } = target;
  await withActor(actorOf(me), (trx) => recordAudit(trx, action, { type: type ?? 'admin', id }, details));
}

/** "budi.santoso@mail.com" -> "bu***@mail.com" */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 2)}***@${domain}`;
}

adminRouter.get('/stats', async (_req, res) => {
  const row = await db
    .selectNoFrom([
      sql<number>`(select count(*) from customer where deleted_at is null)`.as('customers'),
      sql<number>`(select count(*) from owner where deleted_at is null)`.as('owners'),
      sql<number>`(select count(*) from admin where deleted_at is null)`.as('admins'),
      sql<number>`(select count(*) from boardinghouse where deleted_at is null)`.as('listings'),
      sql<number>`(select count(*) from booking)`.as('bookings'),
      sql<number>`(select count(*) from customer where account_status = 'Suspended') + (select count(*) from owner where account_status = 'Suspended')`.as('suspendedAccounts'),
    ])
    .executeTakeFirstOrThrow();
  res.json({ stats: row });
});

const UsersQuery = z.object({
  type: z.enum(['customer', 'owner']).default('customer'),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
const PAGE_SIZE = 20;

adminRouter.get('/users', async (req, res) => {
  const me = currentAccount(req);
  const { type, q, page } = UsersQuery.parse(req.query);
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const isSuper = me.role === 'super_admin';

  const offset = (page - 1) * PAGE_SIZE;
  const rows = type === 'customer'
    ? await db.selectFrom('customer').select([
        'cust_id as id', 'cust_name as name', 'cust_email as email', 'cust_phone_num as phone',
        'account_status as status', 'email_verified_at', 'created_at', 'last_login_at', 'suspension_reason',
        sql<string>`count(*) over()`.as('total'),
      ]).where('deleted_at', 'is', null)
        .$if(!!like, (qb) => qb.where((eb) => eb.or([eb('cust_name', 'ilike', like!), eb('cust_email', 'ilike', like!)])))
        .orderBy('cust_id').limit(PAGE_SIZE).offset(offset).execute()
    : await db.selectFrom('owner').select([
        'owner_id as id', 'owner_name as name', 'owner_email as email', 'owner_phone_num as phone',
        'account_status as status', 'email_verified_at', 'created_at', 'last_login_at', 'suspension_reason',
        sql<string>`count(*) over()`.as('total'),
      ]).where('deleted_at', 'is', null)
        .$if(!!like, (qb) => qb.where((eb) => eb.or([eb('owner_name', 'ilike', like!), eb('owner_email', 'ilike', like!)])))
        .orderBy('owner_id').limit(PAGE_SIZE).offset(offset).execute();
  res.set('Cache-Control', 'no-store');
  res.json({
    type,
    page,
    total: Number(rows[0]?.total ?? 0),
    users: rows.map((u) => ({
      id: u.id,
      name: u.name,
      // Moderator tidak membutuhkan kontak lengkap untuk tugasnya.
      email: isSuper ? u.email : maskEmail(u.email),
      phone: isSuper ? u.phone : null,
      status: u.status,
      emailVerified: u.email_verified_at !== null,
      createdAt: u.created_at.toISOString(),
      lastLoginAt: u.last_login_at?.toISOString() ?? null,
      suspensionReason: isSuper ? u.suspension_reason : null,
    })),
  });
});

const StatusBody = z.discriminatedUnion('status', [
  z.object({ status: z.literal('Suspended'), reason: z.string().trim().min(5, 'Tuliskan alasan minimal 5 karakter.').max(500) }).strict(),
  z.object({ status: z.literal('Active') }).strict(),
]);

adminRouter.patch('/users/:type/:id/status', requireAdmin('super_admin'), async (req, res) => {
  const type = z.enum(['customer', 'owner']).safeParse(req.params.type);
  const id = IdParam.safeParse(req.params.id);
  if (!type.success || !id.success) throw notFound('Pengguna');
  const body = StatusBody.parse(req.body);
  const target = await findAccount(type.data, id.data);
  if (!target || target.deletedAt) throw notFound('Pengguna');

  if (body.status === 'Suspended') {
    await updateAccount(type.data, id.data, { status: 'Suspended', suspendedAt: new Date(), suspensionReason: body.reason });
    await revokeAllSessions(type.data, id.data, 'suspended');
  } else {
    await updateAccount(type.data, id.data, { status: 'Active', suspendedAt: null, suspensionReason: null });
  }
  await audit(req, body.status === 'Suspended' ? 'user.suspend' : 'user.activate', {
    type: type.data, id: id.data,
    changes: { account_status: { from: target.status, to: body.status } },
    ...(body.status === 'Suspended' && { note: body.reason }),
  });
  res.json({ id: id.data, type: type.data, status: body.status });
});

// ---------------------------------------------------------------- akun admin (Super Admin)

adminRouter.get('/admins', requireAdmin('super_admin'), async (_req, res) => {
  const rows = await db
    .selectFrom('admin')
    .select(['admin_id', 'admin_name', 'admin_email', 'admin_role', 'account_status', 'last_login_at', 'password_changed_at', 'created_at'])
    .where('deleted_at', 'is', null)
    .orderBy('admin_id')
    .execute();
  res.json({
    admins: rows.map((a) => ({
      id: a.admin_id, name: a.admin_name, email: a.admin_email, role: a.admin_role, status: a.account_status,
      // Undangan belum dipakai bila password belum pernah diatur.
      invitationPending: a.password_changed_at === null,
      lastLoginAt: a.last_login_at?.toISOString() ?? null, createdAt: a.created_at.toISOString(),
    })),
  });
});

const CreateAdminBody = z.object({
  email: EmailSchema,
  name: z.string().trim().min(2).max(100),
  role: z.enum(['super_admin', 'moderator']),
}).strict();

adminRouter.post('/admins', requireAdmin('super_admin'), async (req, res) => {
  const me = currentAccount(req);
  const input = CreateAdminBody.parse(req.body);
  // Password acak yang tidak diketahui siapa pun; admin baru membuat password sendiri lewat link undangan.
  const unusable = await hashPassword(randomToken(48));
  let id: string;
  try {
    id = await createAdmin({ ...input, passwordHash: unusable, createdBy: me.id });
  } catch (err) {
    if (isEmailTaken(err)) throw new AppError(409, 'EMAIL_TAKEN', 'Email ini sudah dipakai akun lain.');
    throw err;
  }
  await sendAdminInvite(id, input.email, input.name);
  await audit(req, 'admin.create', { id, role: input.role });
  res.status(201).json({ id, email: input.email, name: input.name, role: input.role, invitationPending: true });
});

const UpdateAdminBody = z.object({
  role: z.enum(['super_admin', 'moderator']).optional(),
  status: z.enum(['Active', 'Suspended']).optional(),
  reason: z.string().trim().min(5).max(500).optional(),
}).strict().refine((v) => v.role || v.status, 'Tidak ada perubahan.')
  .refine((v) => v.status !== 'Suspended' || !!v.reason, { path: ['reason'], message: 'Tuliskan alasan penangguhan.' });

adminRouter.patch('/admins/:id', requireAdmin('super_admin'), async (req, res) => {
  const me = currentAccount(req);
  const id = IdParam.safeParse(req.params.id);
  if (!id.success) throw notFound('Admin');
  const body = UpdateAdminBody.parse(req.body);
  if (id.data === me.id) throw new AppError(409, 'SELF_CHANGE', 'Kamu tidak bisa mengubah peran atau status akunmu sendiri.');
  const target = await findAccount('admin' as AccountType, id.data);
  if (!target || target.deletedAt) throw notFound('Admin');

  try {
    await updateAccount('admin', id.data, {
      ...(body.role && { role: body.role }),
      ...(body.status === 'Suspended' && { status: 'Suspended', suspendedAt: new Date(), suspensionReason: body.reason ?? null }),
      ...(body.status === 'Active' && { status: 'Active', suspendedAt: null, suspensionReason: null }),
    });
  } catch (err) {
    // Trigger database: minimal satu Super Admin aktif harus tersisa.
    if (isRaisedException(err)) throw new AppError(409, 'LAST_SUPER_ADMIN', 'Harus tetap ada minimal satu Super Admin aktif.');
    throw err;
  }
  // Perubahan peran atau penangguhan: semua sesi admin itu dicabut agar hak baru langsung berlaku.
  await revokeAllSessions('admin', id.data, body.status === 'Suspended' ? 'suspended' : 'admin');
  await audit(req, 'admin.update', {
    id: id.data, ...body,
    changes: {
      ...(body.role && body.role !== target.role && { admin_role: { from: target.role, to: body.role } }),
      ...(body.status && body.status !== target.status && { account_status: { from: target.status, to: body.status } }),
    },
    ...(body.reason && { note: body.reason }),
  });
  res.json({ id: id.data, ...body });
});
