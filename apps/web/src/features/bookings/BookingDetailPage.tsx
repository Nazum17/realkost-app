import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ReasonDialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api, ApiError, type Booking } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import { BOOKING_STATUS, PAYMENT_STATUS } from '../../lib/labels';
import { NotFoundPage } from '../coming-soon/NotFoundPage';
import d from '../dashboard/Dashboard.module.css';
import styles from './Booking.module.css';
import { BookingTimeline } from './BookingTimeline';
import { ReviewForm } from './ReviewForm';

export function BookingDetailPage() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['customer', 'booking', id], queryFn: () => api.customer.booking(id) });
  if (q.isError) {
    if (q.error instanceof ApiError && q.error.status === 404) return <NotFoundPage />;
    return <ErrorState message={q.error.message} retry={() => q.refetch()} />;
  }
  if (q.isPending) return <p role="status">Memuat pesanan…</p>;
  return <Detail booking={q.data.booking} />;
}

function Detail({ booking: b }: { booking: Booking }) {
  const qc = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);
  const s = BOOKING_STATUS[b.status];
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['customer'] });
  };

  return (
    <article className={styles.detail}>
      <header>
        <Link to="/akun/pesanan" className={styles.back}>Riwayat pesanan</Link>
        <div className={styles.detailTitle}>
          <h1 className={d.pageTitle}>{b.listing.name}</h1>
          <StatusBadge label={s.label} tone={s.tone} />
        </div>
        <p className={d.lede}>
          Kamar {b.roomNumber}, {b.listing.address}{b.listing.district ? `, ${b.listing.district}` : ''}. No. pesanan <span className="num">{b.id}</span>.
        </p>
      </header>

      <div className={styles.detailGrid}>
        <div className={styles.detailMain}>
          <dl className={styles.facts}>
            <div><dt>Mulai</dt><dd>{formatDate(b.startDate)}</dd></div>
            <div><dt>Selesai</dt><dd>{formatDate(b.endDate)}</dd></div>
            <div><dt>Durasi</dt><dd>{b.months} bulan</dd></div>
            <div><dt>Harga per bulan</dt><dd className="num">{formatRupiah(b.pricePerMonth)}</dd></div>
            <div className={styles.factTotal}><dt>Total</dt><dd className="num">{formatRupiah(b.totalPrice)}</dd></div>
          </dl>

          {b.requestNote && <p className={styles.quote}><b>Catatanmu untuk pemilik:</b> {b.requestNote}</p>}
          {b.status === 'Rejected' && b.decisionNote && <p className={f.alert}><b>Alasan pemilik:</b> {b.decisionNote}</p>}
          {b.status === 'Expired' && (
            <p className={f.info}>
              {b.decidedAt ? 'Batas pembayaran 24 jam terlewati, jadi kamar dilepas untuk penyewa lain.' : 'Pemilik belum menjawab dalam 48 jam, jadi pengajuan ditutup otomatis.'}
              {' '}<Link to={`/kos/${b.listing.id}`}>Ajukan lagi</Link>
            </p>
          )}

          {b.status === 'AwaitingPayment' && <PaymentPanel booking={b} onPaid={refresh} />}
          {(b.status === 'Confirmed' || b.status === 'Active') && (
            <p className={f.success}>
              {b.payment?.provider === 'demo'
                ? `Pembayaran simulasi ${formatRupiah(b.payment.total)} tercatat${b.payment.paidAt ? ` pada ${formatDate(b.payment.paidAt)}` : ''}. Ini demo: tidak ada uang yang berpindah.`
                : `Pembayaran ${formatRupiah(b.payment?.total ?? b.totalPrice)} sudah diverifikasi${b.payment?.paidAt ? ` pada ${formatDate(b.payment.paidAt)}` : ''}.`}{' '}
              Pembatalan setelah bayar belum bisa dilakukan sendiri karena kebijakan refund masih disiapkan; hubungi tim RealKost bila perlu.
            </p>
          )}

          {b.canReview && <ReviewForm bookingId={b.id} onDone={refresh} />}
          {b.reviewId && <p className={f.success}>Terima kasih, ulasanmu sudah tayang di <Link to={`/kos/${b.listing.id}#ulasan`}>halaman kos</Link>.</p>}

          {(b.status === 'Pending' || b.status === 'AwaitingPayment') && (
            <div>
              <button type="button" className={f.buttonDanger} onClick={() => setCancelOpen(true)}>Batalkan pesanan</button>
            </div>
          )}
        </div>

        <section className={styles.detailSide} aria-labelledby="riwayat">
          <h2 id="riwayat" className={d.sectionTitle}>Riwayat</h2>
          {b.events && <BookingTimeline events={b.events} />}
        </section>
      </div>

      <ReasonDialog
        open={cancelOpen}
        title="Batalkan pesanan ini?"
        description="Kamar akan dilepas untuk penyewa lain. Tagihan yang belum dibayar ikut ditutup."
        label="Alasan (opsional)"
        confirmLabel="Ya, batalkan"
        minLength={0}
        danger
        onClose={() => setCancelOpen(false)}
        onConfirm={async (reason) => {
          await api.customer.cancelBooking(b.id, reason || undefined);
          refresh();
        }}
      />
    </article>
  );
}

function useCountdown(target: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!target) return null;
  const ms = new Date(target).getTime() - now;
  if (ms <= 0) return 'waktu habis';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h} jam ${m} menit lagi` : `${m} menit lagi`;
}

/**
 * Pembayaran lewat halaman Midtrans (Sandbox). Status lunas TIDAK pernah ditentukan di sini:
 * setelah kembali dari Midtrans, halaman meminta server mengecek status ke Midtrans.
 */
function PaymentPanel({ booking: b, onPaid }: { booking: Booking; onPaid: () => void }) {
  const [params, setParams] = useSearchParams();
  const left = useCountdown(b.paymentDueAt);
  const info = useQuery({ queryKey: ['customer', 'payment', b.id], queryFn: () => api.customer.payment(b.id) });
  const start = useMutation({
    mutationFn: () => api.customer.startPayment(b.id),
    onSuccess: ({ payment }) => {
      if (payment.redirectUrl) window.location.assign(payment.redirectUrl);
    },
  });
  const check = useMutation({
    mutationFn: () => api.customer.refreshPayment(b.id),
    onSuccess: (r) => {
      if (r.payment?.status === 'Paid') onPaid();
      void info.refetch();
    },
  });
  const checkedReturn = useRef(false);
  useEffect(() => {
    if (params.get('pembayaran') === 'selesai' && !checkedReturn.current) {
      checkedReturn.current = true;
      check.mutate();
      params.delete('pembayaran');
      setParams(params, { replace: true });
    }
  }, [params, setParams, check]);

  const demo = useMutation({
    mutationFn: () => api.customer.payDemo(b.id),
    onSuccess: () => onPaid(),
  });

  const mode = info.data?.mode;
  const configured = info.data?.configured ?? true;
  const payment = info.data?.payment;
  const error = start.error ?? check.error ?? demo.error ?? info.error;

  return (
    <section className={styles.payPanel} aria-labelledby="bayar">
      <div className={styles.payHead}>
        <h2 id="bayar">Selesaikan pembayaran</h2>
        {left && <p className={styles.countdown}>Sisa waktu <b>{left}</b></p>}
      </div>
      <p className={styles.payAmount}>
        <span>Tagihan pertama</span>{' '}
        <b className="num">{info.isPending ? '…' : formatRupiah(info.data?.amountDue ?? b.totalPrice)}</b>
      </p>
      <p className={styles.payNote}>
        Berisi sewa bulan ke-1 dan deposit (bila ada).{b.months > 1 && ' Bulan berikutnya ditagih per bulan, bukan sekaligus.'}
      </p>
      {info.isPending ? (
        <p className={styles.payNote}>Memuat status tagihan…</p>
      ) : mode === 'demo' ? (
        <div className={styles.demoPay}>
          <p className={styles.demoLabel}>Mode simulasi</p>
          <p>
            Server ini dipakai untuk demo. Tombol di bawah mencatat pembayaran tiruan sebesar tagihan: tidak ada uang yang ditarik dan
            tidak ada data kartu atau rekening yang diminta.
          </p>
          <div className={styles.payActions}>
            <button type="button" className={f.buttonLamp} onClick={() => demo.mutate()} disabled={demo.isPending}>
              {demo.isPending ? 'Mencatat simulasi…' : 'Bayar (simulasi)'}
            </button>
          </div>
        </div>
      ) : !configured ? (
        <p className={f.info}>Pembayaran online belum diaktifkan di server ini. Kamar tetap ditahan sampai batas waktu; hubungi pemilik bila perlu.</p>
      ) : (
        <>
          <div className={styles.payActions}>
            <button type="button" className={f.buttonLamp} onClick={() => start.mutate()} disabled={start.isPending}>
              {start.isPending ? 'Menyiapkan tagihan…' : payment?.status === 'Unpaid' ? 'Lanjutkan pembayaran' : 'Bayar sekarang'}
            </button>
            {payment && (
              <button type="button" className={f.buttonGhost} onClick={() => check.mutate()} disabled={check.isPending}>
                {check.isPending ? 'Mengecek…' : 'Cek status pembayaran'}
              </button>
            )}
          </div>
          <p className={styles.payNote}>
            Kamu akan dibawa ke halaman Midtrans (mode uji coba/Sandbox, tidak ada uang sungguhan). Status lunas dicatat setelah RealKost
            menerima konfirmasi langsung dari Midtrans.
          </p>
          {payment && <p className={styles.payNote}>Status tagihan: {PAYMENT_STATUS[payment.status]}.</p>}
        </>
      )}
      {error && <p className={f.alert} role="alert">{error.message}</p>}
    </section>
  );
}
