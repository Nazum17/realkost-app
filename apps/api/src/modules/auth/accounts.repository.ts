/**
 * Akses tiga tabel akun (customer, owner, admin) lewat satu bentuk `Account`.
 * Query ditulis eksplisit per tabel supaya tetap diperiksa tipe oleh Kysely.
 * Semua pencarian berdasarkan email lewat email_registry (sumber kebenaran lintas peran).
 */
import type { Kysely, Transaction } from 'kysely';
import { db } from '../../db/database.js';
import type { AccountStatus, AccountType, AdminRole, Database } from '../../db/types.js';

type Executor = Kysely<Database> | Transaction<Database>;

export interface Account {
  type: AccountType;
  id: string;
  email: string;
  name: string;
  phone: string | null;
  passwordHash: string;
  status: AccountStatus;
  failedLoginCount: number;
  lockedUntil: Date | null;
  /** Admin tidak punya kolom verifikasi: akunnya dibuat Super Admin dan diaktifkan lewat link undangan. */
  emailVerifiedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  role: AdminRole | null;
  gender: string | null;
  /** Foto profil (hanya penyewa); null = avatar bawaan berupa inisial. */
  avatarUrl: string | null;
  avatarKey: string | null;
}

export async function findRegistryByEmail(email: string, ex: Executor = db) {
  return ex.selectFrom('email_registry').selectAll().where('email_normalized', '=', email).executeTakeFirst();
}

export async function findAccount(type: AccountType, id: string, ex: Executor = db): Promise<Account | undefined> {
  if (type === 'customer') {
    const r = await ex.selectFrom('customer').selectAll().where('cust_id', '=', id).executeTakeFirst();
    return r && {
      type, id: r.cust_id, email: r.cust_email, name: r.cust_name, phone: r.cust_phone_num, passwordHash: r.cust_password,
      status: r.account_status, failedLoginCount: r.failed_login_count, lockedUntil: r.locked_until,
      emailVerifiedAt: r.email_verified_at, deletedAt: r.deleted_at, createdAt: r.created_at, role: null, gender: r.cust_gender,
      avatarUrl: r.avatar_url, avatarKey: r.avatar_key,
    };
  }
  if (type === 'owner') {
    const r = await ex.selectFrom('owner').selectAll().where('owner_id', '=', id).executeTakeFirst();
    return r && {
      type, id: r.owner_id, email: r.owner_email, name: r.owner_name, phone: r.owner_phone_num, passwordHash: r.owner_password,
      status: r.account_status, failedLoginCount: r.failed_login_count, lockedUntil: r.locked_until,
      emailVerifiedAt: r.email_verified_at, deletedAt: r.deleted_at, createdAt: r.created_at, role: null, gender: null, avatarUrl: null, avatarKey: null,
    };
  }
  const r = await ex.selectFrom('admin').selectAll().where('admin_id', '=', id).executeTakeFirst();
  return r && {
    type, id: r.admin_id, email: r.admin_email, name: r.admin_name, phone: null, passwordHash: r.admin_password,
    status: r.account_status, failedLoginCount: r.failed_login_count, lockedUntil: r.locked_until,
    emailVerifiedAt: r.password_changed_at, deletedAt: r.deleted_at, createdAt: r.created_at, role: r.admin_role, gender: null, avatarUrl: null, avatarKey: null,
  };
}

export async function findAccountByEmail(email: string, ex: Executor = db): Promise<Account | undefined> {
  const reg = await findRegistryByEmail(email, ex);
  return reg ? findAccount(reg.account_type, reg.account_id, ex) : undefined;
}

/** Kolom yang boleh diubah lewat fungsi ini. Nama kolom password berbeda per tabel. */
export interface AccountPatch {
  passwordHash?: string;
  failedLoginCount?: number;
  lockedUntil?: Date | null;
  lastLoginAt?: Date;
  emailVerifiedAt?: Date;
  passwordChangedAt?: Date;
  status?: AccountStatus;
  suspendedAt?: Date | null;
  suspensionReason?: string | null;
  name?: string;
  phone?: string | null;
  gender?: string | null;
  role?: AdminRole;
}

export async function updateAccount(type: AccountType, id: string, p: AccountPatch, ex: Executor = db): Promise<void> {
  const common = {
    ...(p.failedLoginCount !== undefined && { failed_login_count: p.failedLoginCount }),
    ...(p.lockedUntil !== undefined && { locked_until: p.lockedUntil }),
    ...(p.lastLoginAt !== undefined && { last_login_at: p.lastLoginAt }),
    ...(p.passwordChangedAt !== undefined && { password_changed_at: p.passwordChangedAt }),
    ...(p.status !== undefined && { account_status: p.status }),
    ...(p.suspendedAt !== undefined && { suspended_at: p.suspendedAt }),
    ...(p.suspensionReason !== undefined && { suspension_reason: p.suspensionReason }),
  };
  if (type === 'customer') {
    await ex.updateTable('customer').set({
      ...common,
      ...(p.passwordHash !== undefined && { cust_password: p.passwordHash }),
      ...(p.emailVerifiedAt !== undefined && { email_verified_at: p.emailVerifiedAt }),
      ...(p.name !== undefined && { cust_name: p.name }),
      ...(p.phone !== undefined && { cust_phone_num: p.phone }),
      ...(p.gender !== undefined && { cust_gender: p.gender }),
    }).where('cust_id', '=', id).execute();
  } else if (type === 'owner') {
    await ex.updateTable('owner').set({
      ...common,
      ...(p.passwordHash !== undefined && { owner_password: p.passwordHash }),
      ...(p.emailVerifiedAt !== undefined && { email_verified_at: p.emailVerifiedAt }),
      ...(p.name !== undefined && { owner_name: p.name }),
      ...(p.phone !== undefined && { owner_phone_num: p.phone }),
    }).where('owner_id', '=', id).execute();
  } else {
    await ex.updateTable('admin').set({
      ...common,
      ...(p.passwordHash !== undefined && { admin_password: p.passwordHash }),
      ...(p.name !== undefined && { admin_name: p.name }),
      ...(p.role !== undefined && { admin_role: p.role }),
    }).where('admin_id', '=', id).execute();
  }
}

export interface NewPublicAccount {
  type: 'customer' | 'owner';
  email: string;
  name: string;
  phone: string | null;
  passwordHash: string;
  gender: string | null;
}

/** Membuat akun Customer/Owner. Email ganda ditolak database (trigger email_registry). */
export async function createPublicAccount(a: NewPublicAccount, ex: Executor = db): Promise<string> {
  if (a.type === 'customer') {
    const r = await ex.insertInto('customer').values({
      cust_email: a.email, cust_name: a.name, cust_phone_num: a.phone, cust_password: a.passwordHash, cust_gender: a.gender,
    }).returning('cust_id').executeTakeFirstOrThrow();
    return r.cust_id;
  }
  const r = await ex.insertInto('owner').values({
    owner_email: a.email, owner_name: a.name, owner_phone_num: a.phone, owner_password: a.passwordHash,
  }).returning('owner_id').executeTakeFirstOrThrow();
  return r.owner_id;
}

export async function createAdmin(
  a: { email: string; name: string; role: AdminRole; passwordHash: string; createdBy: string | null },
  ex: Executor = db,
): Promise<string> {
  const r = await ex.insertInto('admin').values({
    admin_email: a.email, admin_name: a.name, admin_role: a.role, admin_password: a.passwordHash, created_by: a.createdBy,
  }).returning('admin_id').executeTakeFirstOrThrow();
  return r.admin_id;
}

/** Data akun yang aman dikirim ke pemiliknya sendiri. */
export function toPublicAccount(a: Account) {
  return {
    type: a.type,
    id: a.id,
    email: a.email,
    name: a.name,
    phone: a.phone,
    gender: a.gender,
    role: a.role,
    emailVerified: a.type === 'admin' ? true : a.emailVerifiedAt !== null,
    createdAt: a.createdAt.toISOString(),
    avatarUrl: a.avatarUrl,
  };
}

/**
 * Mengganti (atau mengosongkan) foto profil penyewa dan mengembalikan key file lama,
 * supaya file lama baru dihapus setelah database berubah. Baris dikunci agar dua unggahan bersamaan tidak saling menimpa.
 */
export async function setCustomerAvatar(
  customerId: string,
  next: { url: string; key: string } | null,
): Promise<string | null> {
  return db.transaction().execute(async (trx) => {
    const cur = await trx.selectFrom('customer').select('avatar_key')
      .where('cust_id', '=', customerId).forUpdate().executeTakeFirst();
    await trx.updateTable('customer')
      .set({ avatar_url: next?.url ?? null, avatar_key: next?.key ?? null })
      .where('cust_id', '=', customerId).execute();
    return cur?.avatar_key ?? null;
  });
}
