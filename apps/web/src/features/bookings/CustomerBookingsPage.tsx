import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api, type Booking } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import { BOOKING_STATUS, paymentLabel } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';
import styles from './Booking.module.css';

export function CustomerBookingsPage() {
  const q = useQuery({ queryKey: ['customer', 'bookings'], queryFn: api.customer.bookings });
  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Riwayat pesanan</h1>
        <p className={d.lede}>Pengajuan sewa, status pembayaran, dan riwayat kamar yang pernah kamu tempati.</p>
      </header>
      {q.isPending ? (
        <p role="status">Memuat pesanan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : q.data.bookings.length === 0 ? (
        <div className={d.empty}>
          <p>Kamu belum pernah memesan kamar. Cari kos yang cocok, lalu ajukan sewa langsung dari halaman kosnya.</p>
          <Link className={f.buttonLamp} to="/cari">Cari kos</Link>
        </div>
      ) : (
        <ul className={d.bookings}>
          {q.data.bookings.map((b) => <BookingItem key={b.id} b={b} />)}
        </ul>
      )}
    </>
  );
}

/** Kalimat tindakan berikutnya untuk penyewa — satu kalimat, bukan deretan label. */
export function nextStep(b: Booking): string | null {
  switch (b.status) {
    case 'Pending':
      return 'Menunggu jawaban pemilik, paling lama 48 jam.';
    case 'AwaitingPayment':
      return b.paymentDueAt ? `Bayar sebelum ${new Date(b.paymentDueAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Selesaikan pembayaran.';
    case 'Confirmed':
      return `Kamar sudah pasti untukmu mulai ${formatDate(b.startDate)}.`;
    case 'Completed':
      return b.canReview ? 'Masa sewa selesai. Ceritakan pengalamanmu untuk calon penyewa lain.' : null;
    default:
      return null;
  }
}

function BookingItem({ b }: { b: Booking }) {
  const s = BOOKING_STATUS[b.status];
  const step = nextStep(b);
  return (
    <li className={d.booking}>
      <div>
        <h3><Link to={`/akun/booking/${b.id}`}>{b.listing.name}</Link></h3>
        <p className={d.meta}>Kamar {b.roomNumber ?? '–'}, {[b.listing.district, b.listing.city].filter(Boolean).join(', ')}</p>
      </div>
      <StatusBadge label={s.label} tone={s.tone} />
      <dl className={d.bookingFacts}>
        <div><dt>Mulai</dt><dd>{formatDate(b.startDate)}</dd></div>
        <div><dt>Durasi</dt><dd>{b.months} bulan</dd></div>
        <div><dt>Total</dt><dd className="num">{formatRupiah(b.totalPrice)}</dd></div>
        <div><dt>Pembayaran</dt><dd>{b.payment ? paymentLabel(b.payment) : 'Belum ada'}</dd></div>
      </dl>
      {step && (
        <p className={`${styles.nextStep} ${b.status === 'AwaitingPayment' || b.canReview ? styles.nextStepAct : ''}`}>
          {step} <Link to={`/akun/booking/${b.id}`}>{b.status === 'AwaitingPayment' ? 'Bayar sekarang' : 'Lihat detail'}</Link>
        </p>
      )}
    </li>
  );
}
