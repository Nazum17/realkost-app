import { env } from '../../config/env.js';
import { db } from '../../db/database.js';
import { mailer } from '../../lib/mailer.js';

export type OwnerNotice = 'owner_booking_request' | 'owner_booking_paid';

const rupiah = (n: number) => `Rp${Math.round(n).toLocaleString('id-ID')}`;

/**
 * Email pemberitahuan ke pemilik kos: ada pengajuan sewa baru, atau pembayaran booking selesai.
 *
 * Dipanggil SETELAH transaksi commit dan bersifat best-effort: kegagalan membaca data atau mengirim
 * email hanya dicatat (tanpa isi email), tidak pernah membatalkan booking/pembayaran yang sudah sah.
 * Isi email sengaja minimal (tanpa email/telepon penyewa); detail lengkap ada di dashboard.
 */
export async function notifyOwner(kind: OwnerNotice, bookingId: string): Promise<void> {
  try {
    const b = await db.selectFrom('booking')
      .innerJoin('room', 'room.room_id', 'booking.room_id')
      .innerJoin('boardinghouse', 'boardinghouse.b_house_id', 'room.b_house_id')
      .innerJoin('owner', 'owner.owner_id', 'boardinghouse.owner_id')
      .innerJoin('customer', 'customer.cust_id', 'booking.cust_id')
      .select([
        'booking.booking_id', 'booking.date_initiation', 'booking.rent_duration', 'booking.total_price',
        'room.room_number', 'boardinghouse.place_name', 'owner.owner_email', 'owner.email_verified_at', 'customer.cust_name',
      ])
      .where('booking.booking_id', '=', bookingId)
      .executeTakeFirst();
    if (!b || !b.email_verified_at) return;

    const kamar = `${b.place_name}${b.room_number ? `, kamar ${b.room_number}` : ''}`;
    const detail = `${env.CORS_ORIGIN}/akun/pesanan`;
    const mulai = new Date(`${b.date_initiation}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const ringkas = `${kamar}\nPenyewa: ${b.cust_name}\nMulai: ${mulai}, ${b.rent_duration} bulan\nTotal: ${rupiah(Number(b.total_price))}`;

    if (kind === 'owner_booking_request') {
      await mailer.send({
        kind,
        to: b.owner_email,
        subject: `Pengajuan sewa baru: ${kamar}`,
        text: `Ada pengajuan sewa baru (booking #${b.booking_id}).\n\n${ringkas}\n\n` +
          `Terima atau tolak dalam 48 jam; setelah itu pengajuan kedaluwarsa otomatis.\n${detail}`,
      });
    } else {
      await mailer.send({
        kind,
        to: b.owner_email,
        subject: `Booking #${b.booking_id} sudah dibayar`,
        text: `Pembayaran booking #${b.booking_id} sudah tercatat lunas dan booking terkonfirmasi.\n\n${ringkas}\n\n` +
          (env.PAYMENT_MODE === 'demo' ? 'Catatan: server ini memakai pembayaran SIMULASI. Tidak ada uang yang ditransfer.\n\n' : '') +
          `Lihat detailnya:\n${detail}`,
      });
    }
  } catch (err) {
    console.error(`[notify] ${kind} untuk booking ${bookingId} gagal (${err instanceof Error ? err.name : 'error'}).`);
  }
}
