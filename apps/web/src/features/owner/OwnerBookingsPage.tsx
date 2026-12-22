import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ReasonDialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api, type Booking } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import { BOOKING_STATUS, paymentLabel } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';
import styles from './Owner.module.css';

const FILTERS: { value: string; label: string }[] = [
  { value: 'open', label: 'Berjalan' },
  { value: 'Pending', label: 'Perlu dijawab' },
  { value: 'AwaitingPayment', label: 'Menunggu bayar' },
  { value: 'Active', label: 'Ditempati' },
  { value: '', label: 'Semua' },
];

export function OwnerBookingsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('status') ?? 'open';
  const status = raw === 'all' ? '' : raw;
  const q = useQuery({ queryKey: ['owner', 'bookings', status], queryFn: () => api.owner.bookings(status || undefined) });
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState<Booking | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ['owner'] });

  async function accept(b: Booking) {
    setBusy(b.id);
    setError(null);
    try {
      await api.owner.acceptBooking(b.id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menerima pengajuan.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Pesanan masuk</h1>
        <p className={d.lede}>
          Jawab pengajuan dalam 48 jam. Setelah diterima, penyewa punya waktu 24 jam untuk membayar; kamar baru dianggap terpesan setelah
          pembayaran diverifikasi.
        </p>
      </header>

      <div className={`${styles.filterTabs} scroll-hint`} role="tablist" aria-label="Saring status">
        {FILTERS.map((x) => (
          <button key={x.value} type="button" role="tab" aria-selected={status === x.value}
            onClick={() => setParams(x.value === 'open' ? {} : { status: x.value || 'all' })}>
            {x.label}
          </button>
        ))}
      </div>

      {error && <p className={f.alert} role="alert">{error}</p>}

      {q.isPending ? (
        <p role="status">Memuat pesanan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : q.data.bookings.length === 0 ? (
        <div className={d.empty}><p>Tidak ada pesanan di kelompok ini.</p></div>
      ) : (
        <ul className={styles.requestList}>
          {q.data.bookings.map((b) => {
            const s = BOOKING_STATUS[b.status];
            return (
              <li key={b.id} className={`${styles.request} ${b.status === 'Pending' ? styles.requestNew : ''}`}>
                <div className={styles.requestWho}>
                  <b>{b.tenant?.name}</b>
                  <span>{b.tenant?.phone ?? 'Tanpa nomor HP'}</span>
                </div>
                <div className={styles.requestWhat}>
                  <span>{b.listing.name}, kamar {b.roomNumber}</span>
                  <span className="num">{formatDate(b.startDate)} sampai {formatDate(b.endDate)} ({b.months} bulan)</span>
                  {b.requestNote && <q className={styles.requestNote}>{b.requestNote}</q>}
                </div>
                <div className={styles.requestState}>
                  <StatusBadge label={s.label} tone={s.tone} />
                  <b className="num">{formatRupiah(b.totalPrice)}</b>
                  {b.payment && <small>{paymentLabel(b.payment)}</small>}
                </div>
                {b.status === 'Pending' && (
                  <div className={styles.requestActions}>
                    <button type="button" className={`${f.button} ${f.small}`} disabled={busy === b.id} onClick={() => accept(b)}>
                      {busy === b.id ? 'Memproses…' : 'Terima'}
                    </button>
                    <button type="button" className={`${f.buttonGhost} ${f.small}`} disabled={busy === b.id} onClick={() => setRejecting(b)}>Tolak</button>
                  </div>
                )}
                {b.status === 'Rejected' && b.decisionNote && <p className={styles.requestFoot}>Alasan: {b.decisionNote}</p>}
              </li>
            );
          })}
        </ul>
      )}

      <ReasonDialog
        open={rejecting !== null}
        title={`Tolak pengajuan ${rejecting?.tenant?.name ?? ''}?`}
        description="Alasan dikirim ke calon penyewa. Tulis dengan sopan dan jelas."
        label="Alasan penolakan"
        confirmLabel="Tolak pengajuan"
        minLength={5}
        danger
        onClose={() => setRejecting(null)}
        onConfirm={async (reason) => {
          await api.owner.rejectBooking(rejecting!.id, reason);
          await refresh();
        }}
      />
    </>
  );
}
