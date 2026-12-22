/**
 * Arsipkan listing (pengganti "hapus" untuk pemilik). Riwayat tidak pernah dihapus.
 *
 *   Pengajuan yang belum diterima (Pending)        → ditolak pemilik dengan alasan yang jelas.
 *   Diterima tetapi belum dibayar (AwaitingPayment) → dibatalkan oleh aturan sistem; tagihan pembayaran ditutup.
 *   Sudah dibayar tetapi belum masuk (Confirmed)    → tetap berlaku (uang sudah diterima), penyewa tetap masuk sesuai tanggal.
 *   Sedang menghuni (Active)                        → tetap berlaku: tagihan, pembayaran, chat, dan pengaduan berjalan.
 * Listing langsung hilang dari marketplace dan tidak bisa dipesan (trigger booking_before_insert_archived).
 * Setiap penyewa yang terdampak menerima pesan otomatis di chat dengan pemilik.
 */
import { sql } from 'kysely';
import { actorOf, withActor, type Trx } from '../../db/actor.js';
import { db } from '../../db/database.js';
import { AppError } from '../../lib/errors.js';
import type { Account } from '../auth/accounts.repository.js';
import * as repo from './property.repository.js';

export interface ArchiveImpact {
  pending: number;
  awaitingPayment: number;
  confirmed: number;
  active: number;
}

const OPEN = ['Pending', 'AwaitingPayment', 'Confirmed', 'Active'] as const;

async function openBookings(exec: typeof db | Trx, listingId: string) {
  return exec.selectFrom('booking as b').innerJoin('room as r', 'r.room_id', 'b.room_id')
    .where('r.b_house_id', '=', listingId).where('b.booking_status', 'in', [...OPEN])
    .select(['b.booking_id', 'b.booking_status', 'b.cust_id', 'b.date_initiation', 'r.room_number'])
    .orderBy('b.booking_id').execute();
}

const tally = (rows: { booking_status: string }[]): ArchiveImpact => ({
  pending: rows.filter((b) => b.booking_status === 'Pending').length,
  awaitingPayment: rows.filter((b) => b.booking_status === 'AwaitingPayment').length,
  confirmed: rows.filter((b) => b.booking_status === 'Confirmed').length,
  active: rows.filter((b) => b.booking_status === 'Active').length,
});

/** Pratinjau dampak sebelum pemilik mengonfirmasi. */
export async function archiveImpact(owner: Account, listingId: string): Promise<ArchiveImpact> {
  const house = await repo.findOwnerListing(owner.id, listingId);
  if (!house) throw new AppError(404, 'NOT_FOUND', 'Kos tidak ditemukan.');
  return tally(await openBookings(db, listingId));
}

const setActor = (trx: Trx, type: string, id: string) =>
  sql`select set_config('realkost.actor_type', ${type}, true), set_config('realkost.actor_id', ${id}, true)`.execute(trx);

const fmtDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function noticeFor(status: string, place: string, room: string | null, start: string) {
  const kamar = room ? ` kamar ${room}` : '';
  switch (status) {
    case 'Pending': return `[Pesan otomatis RealKost] ${place} tidak lagi menerima penyewa baru, jadi pengajuan sewa${kamar} ditolak. Tidak ada biaya yang ditagihkan. Silakan cari kos lain di RealKost.`;
    case 'AwaitingPayment': return `[Pesan otomatis RealKost] ${place} tidak lagi menerima penyewa baru. Pesanan${kamar} yang belum dibayar dibatalkan dan tagihannya ditutup, jadi tidak perlu membayar.`;
    case 'Confirmed': return `[Pesan otomatis RealKost] ${place} tidak lagi tampil di marketplace, tetapi sewa${kamar} yang sudah kamu bayar tetap berlaku. Kamu tetap bisa masuk mulai ${fmtDate(start)}.`;
    default: return `[Pesan otomatis RealKost] ${place} tidak lagi tampil di marketplace. Sewa${kamar} kamu tetap berjalan seperti biasa: tagihan, pembayaran, chat, dan pengaduan tetap bisa dipakai.`;
  }
}

export async function archiveListing(owner: Account, listingId: string, reason: string | null) {
  return withActor(actorOf(owner), async (trx) => {
    const locked = await repo.lockOwnedListing(trx, owner.id, listingId);
    const house = await trx.selectFrom('boardinghouse').select(['archived_at', 'place_name']).where('b_house_id', '=', listingId).executeTakeFirstOrThrow();
    if (house.archived_at) throw new AppError(409, 'ALREADY_ARCHIVED', 'Kos ini sudah diarsipkan.');

    const rows = await openBookings(trx, listingId);
    const impact = tally(rows);

    for (const b of rows.filter((x) => x.booking_status === 'Pending')) {
      await trx.updateTable('booking').set({ booking_status: 'Rejected', decision_note: 'Kos tidak lagi menerima penyewa baru (listing diarsipkan pemilik).' })
        .where('booking_id', '=', b.booking_id).execute();
    }
    // Pembatalan pesanan yang belum dibayar adalah aturan sistem (pemilik tidak boleh membatalkan langsung).
    await setActor(trx, 'system', '');
    for (const b of rows.filter((x) => x.booking_status === 'AwaitingPayment')) {
      await trx.updateTable('booking').set({ booking_status: 'Cancelled', cancel_reason: 'Kos diarsipkan pemilik sebelum pembayaran.' })
        .where('booking_id', '=', b.booking_id).execute();
      await trx.updateTable('payment').set({ payment_status: 'Cancelled' })
        .where('booking_id', '=', b.booking_id).where('payment_status', '=', 'Unpaid').execute();
    }
    // Pemberitahuan ke penyewa: satu pesan per pesanan, di percakapan kos ini (dibuat bila belum ada).
    for (const b of rows) {
      await trx.insertInto('conversation').values({ b_house_id: listingId, cust_id: b.cust_id })
        .onConflict((oc) => oc.constraint('conversation_house_cust_uq').doNothing()).execute();
      const cv = await trx.selectFrom('conversation').select('conversation_id')
        .where('b_house_id', '=', listingId).where('cust_id', '=', b.cust_id).executeTakeFirstOrThrow();
      await trx.insertInto('chat_message').values({
        conversation_id: cv.conversation_id, sender_type: 'owner', sender_id: owner.id,
        body: noticeFor(b.booking_status, locked.place_name, b.room_number, b.date_initiation),
      }).execute();
    }
    await setActor(trx, 'owner', owner.id);
    await trx.updateTable('boardinghouse').set({ archived_at: new Date(), archive_reason: reason })
      .where('b_house_id', '=', listingId).execute();
    return { impact, notified: rows.length };
  });
}

/** Pulihkan dari arsip: kembali seperti status moderasi terakhirnya. */
export async function restoreListing(owner: Account, listingId: string) {
  await withActor(actorOf(owner), async (trx) => {
    await repo.lockOwnedListing(trx, owner.id, listingId);
    const r = await trx.updateTable('boardinghouse').set({ archived_at: null, archive_reason: null })
      .where('b_house_id', '=', listingId).where('archived_at', 'is not', null).executeTakeFirst();
    if (Number(r.numUpdatedRows) === 0) throw new AppError(409, 'NOT_ARCHIVED', 'Kos ini tidak sedang diarsipkan.');
  });
}
