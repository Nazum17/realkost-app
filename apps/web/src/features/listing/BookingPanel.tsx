import { useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, type ListingDetail, type Room } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import { useAuth } from '../auth/auth';
import styles from './BookingPanel.module.css';

const DURATIONS = [1, 2, 3, 6, 12];

const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addMonths = (iso: string, m: number) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setMonth(d.getMonth() + m);
  return isoLocal(d);
};
const overlaps = (start: string, end: string, ranges: Room['bookedRanges']) => ranges.some((r) => start < r.end && r.start < end);

/** Tanggal mulai paling awal (≥ from) yang tidak bentrok dengan jadwal sewa orang lain selama `months` bulan. */
export function firstFreeStart(from: string, months: number, ranges: Room['bookedRanges'], max: string): string | null {
  let start = from;
  for (let i = 0; i <= ranges.length; i++) {
    const end = addMonths(start, months);
    const hit = ranges.filter((r) => start < r.end && r.start < end).sort((a, b) => b.end.localeCompare(a.end))[0];
    if (!hit) return start <= max ? start : null;
    start = hit.end;
  }
  return null;
}

/**
 * Panel pengajuan sewa dengan rincian bayar. Angka di sini pratinjau; nilai resmi (tagihan bulanan
 * dan deposit) dibuat server saat pemilik menerima pengajuan.
 */
export function BookingPanel({ data, room }: { data: ListingDetail; room: Room | undefined }) {
  const { account } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const ids = { start: useId(), months: useId(), note: useId(), agree: useId() };
  const today = isoLocal(new Date());
  const maxStart = isoLocal(new Date(Date.now() + 180 * 86_400_000));
  const minMonths = room?.minRentMonths ?? 1;
  const defaultStart = isoLocal(new Date(Date.now() + 7 * 86_400_000));
  const [picked, setPicked] = useState<string | null>(null);
  const [months, setMonths] = useState(Math.max(3, minMonths));
  const [note, setNote] = useState('');
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const effectiveMonths = Math.max(months, minMonths);
  // Sebelum penyewa memilih tanggal sendiri, tanggal mulai otomatis digeser ke tanggal pertama yang masih kosong.
  const suggested = room ? firstFreeStart(defaultStart, effectiveMonths, room.bookedRanges, maxStart) : null;
  const start = picked ?? suggested ?? defaultStart;
  const setStart = setPicked;
  const end = start ? addMonths(start, effectiveMonths) : '';
  const alternative = room ? firstFreeStart(start < today ? today : start, effectiveMonths, room.bookedRanges, maxStart) : null;
  const clash = useMemo(() => (room && start ? overlaps(start, end, room.bookedRanges) : false), [room, start, end]);
  const durations = [...new Set([...DURATIONS.filter((m) => m >= minMonths), minMonths])].sort((a, b) => a - b);
  const isCustomer = account?.type === 'customer';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!room) return;
    if (!account) {
      navigate(`/masuk?next=${encodeURIComponent(location.pathname)}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { booking } = await api.customer.createBooking({ roomId: room.id, startDate: start, months: effectiveMonths, note: note.trim() || null });
      await qc.invalidateQueries({ queryKey: ['customer'] });
      navigate(`/akun/booking/${booking.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Pengajuan gagal dikirim. Coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  const blockedReason =
    !room ? 'Pilih kamar yang masih kosong di daftar kamar.'
    : account && !isCustomer ? 'Pengajuan sewa hanya untuk akun penyewa.'
    : null;

  const price = room?.monthlyPrice ?? data.minPrice ?? 0;
  const firstPayment = price + data.deposit;
  const later = effectiveMonths - 1;

  return (
    <form className={styles.panel} onSubmit={submit} noValidate>
      <div className={styles.top}>
        <p className={styles.price}>
          {!room && <span className={styles.from}>mulai </span>}
          <b className="num">{formatRupiah(price)}</b>
          <span className={styles.per}>/bulan</span>
        </p>
        <p className={styles.room}>
          {room
            ? <>Kamar <b>{room.number ?? room.id}</b>{room.size ? `, ${room.size}` : ''}{room.minRentMonths > 1 ? `, minimal ${room.minRentMonths} bulan` : ''}</>
            : 'Belum ada kamar dipilih'}
        </p>
      </div>

      <div className={styles.body}>
        <label className={styles.field} htmlFor={ids.start}>
          <span>Mulai tinggal</span>
          <input id={ids.start} type="date" min={today} max={maxStart} value={start} onChange={(e) => setStart(e.target.value)} disabled={!room} required />
        </label>

        <fieldset className={styles.field} disabled={!room}>
          <legend>Lama sewa</legend>
          <div className={styles.durations} role="radiogroup">
            {durations.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={m === effectiveMonths} className={styles.duration} onClick={() => setMonths(m)}>
                {m} bln
              </button>
            ))}
          </div>
        </fieldset>

        {room && start && (
          <p className={styles.period}>
            <span>{formatDate(start)}</span>
            <span aria-hidden="true" className={styles.periodLine} />
            <span>{formatDate(end)}</span>
          </p>
        )}
        {clash && (
          <div className={`${styles.alert} ${styles.clash}`} role="status">
            <p>
              Kamar ini sudah disewa orang lain{' '}
              {room!.bookedRanges.filter((r) => start < r.end && r.start < end).map((r) => `${formatDate(r.start)} sampai ${formatDate(r.end)}`).join(', ')}.
            </p>
            {alternative ? (
              <button type="button" className={styles.altDate} onClick={() => setPicked(alternative)}>
                Mulai {formatDate(alternative)} saja
              </button>
            ) : (
              <p>Belum ada tanggal kosong untuk {effectiveMonths} bulan dalam 6 bulan ke depan. Pilih lama sewa lain atau kamar lain.</p>
            )}
          </div>
        )}

        {room && start && (
          <section className={styles.summary} aria-label="Rincian pembayaran">
            <h3>Rincian pembayaran</h3>
            <p className={styles.summaryLead}>Dibayar setelah pemilik menerima pengajuan</p>
            <dl>
              <div>
                <dt>Sewa bulan ke-1</dt>
                <dd className="num">{formatRupiah(price)}</dd>
              </div>
              {data.deposit > 0 && (
                <div>
                  <dt>Deposit <small>(sekali bayar)</small></dt>
                  <dd className="num">{formatRupiah(data.deposit)}</dd>
                </div>
              )}
              <div className={styles.grand}>
                <dt>Pembayaran pertama</dt>
                <dd className="num">{formatRupiah(firstPayment)}</dd>
              </div>
            </dl>
            {later > 0 && (
              <p className={styles.later}>
                Lalu <b className="num">{formatRupiah(price)}</b> per bulan untuk {later} bulan berikutnya, ditagih mulai {formatDate(addMonths(start, 1))}.
              </p>
            )}
            <p className={styles.contract}>
              <span>Total nilai sewa {effectiveMonths} bulan</span>
              <b className="num">{formatRupiah(price * effectiveMonths + data.deposit)}</b>
            </p>
          </section>
        )}

        {isCustomer && room && (
          <>
            <label className={styles.field} htmlFor={ids.note}>
              <span>Pesan untuk pemilik <small>(opsional)</small></span>
              <textarea id={ids.note} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: mahasiswa baru, datang sore hari" />
            </label>
            <label className={styles.agree} htmlFor={ids.agree}>
              <input id={ids.agree} type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>Saya sudah membaca aturan kos dan setuju tagihan dibayar tiap bulan sesuai rincian di atas.</span>
            </label>
          </>
        )}

        <button type="submit" className={styles.cta} disabled={Boolean(blockedReason) || clash || busy || (isCustomer && !agree)}>
          {busy ? 'Mengirim…' : account ? 'Ajukan sewa' : 'Masuk untuk mengajukan sewa'}
        </button>
        {error && <p className={styles.alert} role="alert">{error}</p>}
        <p className={styles.note}>
          {blockedReason ?? 'Belum bayar sekarang. Pemilik menjawab dalam 48 jam; setelah diterima kamu punya 24 jam untuk membayar.'}
        </p>
        {account === null && <p className={styles.note}>Belum punya akun? <Link to="/daftar">Daftar sebagai penyewa</Link>.</p>}
      </div>

      <ChatOwner data={data} />
    </form>
  );
}

/** Tombol chat internal dengan pemilik (pengganti WhatsApp). Hanya untuk penyewa; tamu diarahkan masuk. */
function ChatOwner({ data }: { data: ListingDetail }) {
  const { account } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (account && account.type !== 'customer') return data.owner.name ? <p className={styles.owner}>Dikelola oleh {data.owner.name}</p> : null;

  async function start() {
    if (!account) {
      navigate(`/masuk?next=${encodeURIComponent(location.pathname)}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { conversation } = await api.chat.start(data.id);
      navigate(`/akun/pesan?c=${conversation.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Chat belum bisa dibuka. Coba lagi.');
      setBusy(false);
    }
  }

  const since = data.owner.memberSince ? new Date(data.owner.memberSince).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }) : null;
  return (
    <div className={styles.ownerBox}>
      <span className={styles.avatar} aria-hidden="true">{(data.owner.name ?? 'P').trim().charAt(0).toUpperCase()}</span>
      <div className={styles.ownerText}>
        <b>{data.owner.name ?? 'Pemilik kos'}</b>
        {since && <span>Bergabung {since}</span>}
      </div>
      <button type="button" className={styles.chat} onClick={start} disabled={busy}>
        {busy ? 'Membuka…' : 'Chat pemilik'}
      </button>
      {error && <p className={styles.alert} role="alert">{error}</p>}
    </div>
  );
}
