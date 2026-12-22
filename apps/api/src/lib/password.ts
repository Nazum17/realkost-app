import { hash, verify } from '@node-rs/argon2';

/**
 * Argon2id dengan parameter minimum OWASP (m = 19 MiB, t = 2, p = 1).
 * Algoritma bawaan @node-rs/argon2 adalah Argon2id (enum-nya `const enum`, tidak bisa diimpor
 * dengan isolatedModules), jadi hasilnya diperiksa eksplisit di bawah.
 * Database juga menolak password yang bukan hash argon2id (CHECK di M04).
 */
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export async function hashPassword(plain: string): Promise<string> {
  const h = await hash(plain, OPTIONS);
  if (!h.startsWith('$argon2id$')) throw new Error('Hash password bukan argon2id.');
  return h;
}

export const isArgon2idHash = (value: string | null | undefined): value is string =>
  typeof value === 'string' && value.startsWith('$argon2id$');

/**
 * Hash pembanding untuk akun yang tidak ada. Verifikasi tetap dijalankan supaya waktu respons
 * "email tidak terdaftar" dan "password salah" sama, sehingga keberadaan akun tidak bisa ditebak.
 */
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword('realkost-dummy-password-never-valid'));

/**
 * Memeriksa password. Nilai tersimpan yang bukan hash argon2id (misalnya data lama teks biasa)
 * SELALU ditolak; teks biasa tidak pernah dibandingkan langsung.
 */
export async function verifyPassword(stored: string | null | undefined, plain: string): Promise<boolean> {
  if (!isArgon2idHash(stored)) {
    await verify(await getDummyHash(), plain).catch(() => false);
    return false;
  }
  try {
    return await verify(stored, plain);
  } catch {
    return false;
  }
}
