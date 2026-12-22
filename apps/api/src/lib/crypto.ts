import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Token acak 256-bit, aman untuk URL/cookie. */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/** SHA-256 dari token. Database hanya menyimpan nilai ini, tidak pernah token aslinya. */
export const sha256 = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/** Perbandingan waktu-konstan, mencegah serangan timing pada token CSRF. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
