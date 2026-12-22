/**
 * Transaksi dengan identitas pelaku.
 *
 * Trigger database (M05–M07) membaca `realkost.actor_type` dan `realkost.actor_id` untuk
 * memeriksa siapa yang boleh mengubah status listing/booking/pembayaran/ulasan dan untuk
 * mengisi audit_log. Nilai diset dengan `set_config(..., true)` sehingga hanya berlaku di
 * transaksi ini dan tidak bocor ke koneksi pool berikutnya.
 */
import { sql, type Transaction } from 'kysely';
import type { Account } from '../modules/auth/accounts.repository.js';
import { db } from './database.js';
import type { ActorType, Database } from './types.js';

export interface Actor {
  type: ActorType;
  id: string | null;
}

export type Trx = Transaction<Database>;

export const SYSTEM: Actor = { type: 'system', id: null };

export const actorOf = (account: Pick<Account, 'type' | 'id'>): Actor => ({ type: account.type, id: account.id });

export async function withActor<T>(actor: Actor, fn: (trx: Trx) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('realkost.actor_type', ${actor.type}, true),
                     set_config('realkost.actor_id', ${actor.id ?? ''}, true)`.execute(trx);
    return fn(trx);
  });
}

/** Catatan audit aplikasi (aksi yang tidak tercatat otomatis oleh trigger). */
export async function recordAudit(
  trx: Trx,
  action: string,
  target: { type: string; id: string | null },
  details: Record<string, unknown> = {},
): Promise<void> {
  await sql`select realkost_audit(${action}, ${target.type}, ${target.id}, ${JSON.stringify(details)}::jsonb)`.execute(trx);
}
