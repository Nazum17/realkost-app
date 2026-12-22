/** Kode SQLSTATE PostgreSQL yang ditangani aplikasi. */
interface PgError {
  code?: string;
  constraint?: string;
}

const asPg = (err: unknown): PgError => (typeof err === 'object' && err !== null ? (err as PgError) : {});

export const isUniqueViolation = (err: unknown) => asPg(err).code === '23505';
/** ON DELETE RESTRICT: data masih dirujuk tabel lain. */
export const isRestrictViolation = (err: unknown) => asPg(err).code === '23001';
export const isForeignKeyViolation = (err: unknown) => asPg(err).code === '23503';
/** RAISE EXCEPTION dari trigger (mis. menurunkan Super Admin terakhir). */
export const isRaisedException = (err: unknown) => asPg(err).code === 'P0001';

/** Email sudah dipakai akun mana pun (registry lintas peran atau indeks unik per tabel). */
export function isEmailTaken(err: unknown): boolean {
  if (!isUniqueViolation(err)) return false;
  const c = asPg(err).constraint ?? '';
  return ['email_registry_pkey', 'customer_email_uq', 'owner_email_uq', 'admin_email_uq'].includes(c);
}

/** Pelanggaran exclusion constraint (booking_no_overlap: tanggal kamar bertabrakan). */
export const isExclusionViolation = (err: unknown) => asPg(err).code === '23P01';
export const isCheckViolation = (err: unknown) => asPg(err).code === '23514';

/**
 * Error database yang lolos sampai error handler diterjemahkan menjadi respons 4xx yang jelas.
 * Pesan trigger (P0001) ditulis dalam bahasa Indonesia untuk pengguna, jadi aman diteruskan.
 * Kode lain diberi pesan umum supaya nama tabel/constraint tidak bocor.
 */
export function describeDbError(err: unknown): { status: number; code: string; message: string } | null {
  const e = asPg(err);
  switch (e.code) {
    case 'P0001':
      return { status: 409, code: 'RULE_VIOLATION', message: (err as Error).message };
    case '23P01':
      return { status: 409, code: 'BOOKING_CONFLICT', message: 'Kamar sudah dipesan untuk tanggal tersebut. Pilih tanggal atau kamar lain.' };
    case '23505':
      return { status: 409, code: 'DUPLICATE', message: 'Data yang sama sudah ada.' };
    case '23514':
      return { status: 400, code: 'CONSTRAINT_VIOLATION', message: 'Data tidak memenuhi aturan. Periksa kembali isian kamu.' };
    case '23001':
    case '23503':
      return { status: 409, code: 'IN_USE', message: 'Data masih dipakai oleh data lain sehingga tidak bisa diubah atau dihapus.' };
    default:
      return null;
  }
}
