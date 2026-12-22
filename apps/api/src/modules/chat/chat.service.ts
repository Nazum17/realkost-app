/**
 * Chat penyewa ↔ pemilik kos (M10), pengganti tautan WhatsApp.
 *
 * - Satu percakapan per (kos, penyewa); hanya penyewa yang memulai, dan hanya untuk kos yang tayang.
 * - Pesan append-only; pembaruan memakai polling (`after` = id pesan terakhir), tanpa layanan realtime berbayar.
 * - Akses dibatasi peserta: percakapan orang lain diperlakukan sama dengan yang tidak ada (404).
 */
import { sql } from 'kysely';
import { z } from 'zod';
import { actorOf, withActor } from '../../db/actor.js';
import { db } from '../../db/database.js';
import { notFound } from '../../lib/errors.js';
import type { Account } from '../auth/accounts.repository.js';

export type Side = 'customer' | 'owner';

export const StartBody = z.object({ listingId: z.string().regex(/^[0-9]{1,10}$/, 'Kos tidak valid.') }).strict();
export const MessageBody = z.object({
  body: z.string().trim().min(1, 'Pesan tidak boleh kosong.').max(2000, 'Pesan maksimal 2000 karakter.'),
}).strict();
export const MessagesQuery = z.object({ after: z.coerce.number().int().min(0).optional() }).strict();

const sideColumn = (side: Side) => (side === 'customer' ? 'cv.cust_id' : 'cv.owner_id') as 'cv.cust_id' | 'cv.owner_id';

export async function listConversations(side: Side, accountId: string) {
  const other = side === 'customer' ? 'owner' : 'customer';
  const readCol = side === 'customer' ? 'cv.customer_last_read_at' : 'cv.owner_last_read_at';
  const rows = await db.selectFrom('conversation as cv')
    .innerJoin('boardinghouse as h', 'h.b_house_id', 'cv.b_house_id')
    .innerJoin('customer as c', 'c.cust_id', 'cv.cust_id')
    .innerJoin('owner as o', 'o.owner_id', 'cv.owner_id')
    .select([
      'cv.conversation_id', 'cv.last_message_at', 'cv.created_at', 'h.b_house_id', 'h.place_name', 'h.city',
      'c.cust_name', 'o.owner_name',
      // Relasi dari database: penyewa sedang menghuni kos ini (booking Active) atau belum.
      sql<boolean>`exists (select 1 from booking b join room r on r.room_id = b.room_id
        where b.cust_id = cv.cust_id and r.b_house_id = cv.b_house_id and b.booking_status = 'Active')`.as('resident'),
      (eb) => eb.selectFrom('chat_message as m').whereRef('m.conversation_id', '=', 'cv.conversation_id')
        .select(sql<{ body: string; senderType: Side; at: string }>`json_build_object('body', m.body, 'senderType', m.sender_type, 'at', m.created_at)`.as('j'))
        .orderBy('m.message_id', 'desc').limit(1).as('last'),
      (eb) => eb.selectFrom('chat_message as m').whereRef('m.conversation_id', '=', 'cv.conversation_id')
        .where('m.sender_type', '=', other)
        .where((w) => w.or([w(readCol, 'is', null), w('m.created_at', '>', w.ref(readCol))]))
        .select((s) => s.fn.countAll<number>().as('n')).as('unread'),
    ])
    .where(sideColumn(side), '=', accountId)
    .orderBy(sql`coalesce(cv.last_message_at, cv.created_at)`, 'desc')
    .execute();
  return rows.map((r) => ({
    id: r.conversation_id,
    listing: { id: r.b_house_id, name: r.place_name, city: r.city },
    // Hanya nama lawan bicara; email/telepon tidak dikirim.
    with: { name: side === 'customer' ? r.owner_name : r.cust_name },
    /** resident = penyewa sedang menghuni kos ini → pemilik melihat "Penghuni", penyewa melihat "Pemilik kos". */
    relation: r.resident ? 'resident' as const : 'prospect' as const,
    lastMessage: r.last ? { body: r.last.body, mine: r.last.senderType === side, at: new Date(r.last.at).toISOString() } : null,
    lastMessageAt: r.last_message_at?.toISOString() ?? null,
    unread: Number(r.unread ?? 0),
  }));
}

async function ownConversation(side: Side, accountId: string, id: number) {
  const cv = await db.selectFrom('conversation as cv').select(['cv.conversation_id'])
    .where('cv.conversation_id', '=', id).where(sideColumn(side), '=', accountId).executeTakeFirst();
  if (!cv) throw notFound('Percakapan');
  return cv;
}

export async function startConversation(customer: Account, listingId: string) {
  const house = await db.selectFrom('boardinghouse').select(['b_house_id'])
    .where('b_house_id', '=', listingId).where('listing_status', '=', 'approved').where('deleted_at', 'is', null)
    .where('archived_at', 'is', null).executeTakeFirst();
  if (!house) throw notFound('Kos');
  await withActor(actorOf(customer), (trx) => trx.insertInto('conversation')
    .values({ b_house_id: listingId, cust_id: customer.id })
    .onConflict((oc) => oc.constraint('conversation_house_cust_uq').doNothing()).execute());
  const list = await listConversations('customer', customer.id);
  return list.find((c) => c.listing.id === listingId)!;
}

export async function listMessages(side: Side, accountId: string, id: number, after = 0) {
  await ownConversation(side, accountId, id);
  const rows = await db.selectFrom('chat_message').select(['message_id', 'sender_type', 'body', 'created_at'])
    .where('conversation_id', '=', id).where('message_id', '>', after)
    .orderBy('message_id').limit(200).execute();
  return rows.map((m) => ({ id: m.message_id, body: m.body, mine: m.sender_type === side, by: m.sender_type, at: m.created_at.toISOString() }));
}

export async function sendMessage(side: Side, account: Account, id: number, body: string) {
  await ownConversation(side, account.id, id);
  const m = await withActor(actorOf(account), (trx) => trx.insertInto('chat_message').values({
    conversation_id: id, sender_type: side, sender_id: account.id, body,
  }).returning(['message_id', 'sender_type', 'body', 'created_at']).executeTakeFirstOrThrow());
  return { id: m.message_id, body: m.body, mine: true, by: m.sender_type, at: m.created_at.toISOString() };
}

export async function markRead(side: Side, account: Account, id: number) {
  await ownConversation(side, account.id, id);
  await withActor(actorOf(account), (trx) => trx.updateTable('conversation')
    .set(side === 'customer' ? { customer_last_read_at: new Date() } : { owner_last_read_at: new Date() })
    .where('conversation_id', '=', id).execute());
}

export async function unreadTotal(side: Side, accountId: string) {
  const list = await listConversations(side, accountId);
  return list.reduce((s, c) => s + c.unread, 0);
}
