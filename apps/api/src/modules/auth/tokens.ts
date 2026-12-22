/** Token sekali pakai (verifikasi email, reset password). Hanya SHA-256 yang disimpan. */
import { sql } from 'kysely';
import type { Transaction } from 'kysely';
import { db } from '../../db/database.js';
import type { AccountType, Database, TokenPurpose } from '../../db/types.js';
import { randomToken, sha256 } from '../../lib/crypto.js';

export const TOKEN_TTL_MS: Record<TokenPurpose | 'admin_invite', number> = {
  verify_email: 24 * 3_600_000,
  reset_password: 30 * 60_000,
  admin_invite: 48 * 3_600_000,
};

/** Membuat token baru dan membatalkan token lama yang belum dipakai untuk tujuan yang sama. */
export async function issueToken(type: AccountType, id: string, purpose: TokenPurpose, ttlMs: number): Promise<string> {
  const token = randomToken();
  await db.transaction().execute(async (trx) => {
    await trx
      .deleteFrom('auth_token')
      .where('account_type', '=', type)
      .where('account_id', '=', id)
      .where('purpose', '=', purpose)
      .where('used_at', 'is', null)
      .execute();
    await trx
      .insertInto('auth_token')
      .values({ token_hash: sha256(token), purpose, account_type: type, account_id: id, expires_at: new Date(Date.now() + ttlMs) })
      .execute();
  });
  return token;
}

/**
 * Memakai token: mengunci barisnya (FOR UPDATE) lalu menandai used_at, di dalam transaksi pemanggil.
 * Token yang sama tidak bisa dipakai dua kali walau dikirim bersamaan.
 */
export async function consumeToken(trx: Transaction<Database>, token: string, purpose: TokenPurpose) {
  if (typeof token !== 'string' || token.length < 40 || token.length > 64) return undefined;
  const row = await trx
    .selectFrom('auth_token')
    .select(['token_id', 'account_type', 'account_id'])
    .where('token_hash', '=', sha256(token))
    .where('purpose', '=', purpose)
    .where('used_at', 'is', null)
    .where('expires_at', '>', sql<Date>`now()`)
    .forUpdate()
    .executeTakeFirst();
  if (!row) return undefined;
  await trx.updateTable('auth_token').set({ used_at: new Date() }).where('token_id', '=', row.token_id).execute();
  return { accountType: row.account_type, accountId: row.account_id };
}
