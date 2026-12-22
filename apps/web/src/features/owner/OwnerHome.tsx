import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MonthlyBars, RoomDonut } from '../../components/Charts';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { api, type Analytics } from '../../lib/api';
import { usePublicConfig } from '../../lib/config';
import { formatDate, formatRupiah } from '../../lib/format';
import d from '../dashboard/Dashboard.module.css';
import s from '../dashboard/Insight.module.css';
import { ComplaintDigest, MessageDigest, useActiveComplaintList, useConversations, Worklist } from '../dashboard/Worklist';

export const PERIODS = [3, 6, 12] as const;

/** Tanggal awal periode: awal bulan, (n−1) bulan lalu, waktu lokal. */
export function periodFrom(months: number) {
  const now = new Date();
  const d0 = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
  return `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-01`;
}

export function PeriodSwitch({ value, onChange }: { value: number; onChange: (m: number) => void }) {
  return (
    <div className={s.periods} role="group" aria-label="Periode">
      {PERIODS.map((m) => (
        <button key={m} type="button" aria-pressed={value === m} onClick={() => onChange(m)}>{m} bulan</button>
      ))}
    </div>
  );
}

/** Pita uang: angka keuangan periode, langsung dari tagihan di database. */
export function MoneyBand({ a, demo, forAdmin = false }: { a: Analytics; demo: boolean; forAdmin?: boolean }) {
  const { money } = a;
  return (
    <section className={s.money} aria-label="Keuangan periode ini">
      <div className={s.moneyMain}>
        <span>Uang masuk {formatDate(a.period.from)} sampai {formatDate(a.period.to)}</span>
        <b className="num">{formatRupiah(money.collected)}</b>
        <p>Jumlah tagihan yang lunas pada periode ini (sewa dan deposit).{demo && ' Pembayaran di versi ini simulasi, tanpa uang sungguhan.'}</p>
      </div>
      <dl className={s.moneyParts}>
        <div>
          <dt>Pendapatan sewa (kotor)</dt>
          <dd className="num">{formatRupiah(money.gross)}</dd>
        </div>
        <div>
          <dt>Deposit diterima</dt>
          <dd className="num">{formatRupiah(money.deposits)}</dd>
        </div>
        <div>
          <dt>Komisi platform</dt>
          <dd className="num">
            {formatRupiah(money.commission)}
            <small>{money.commissionConfigured ? `Tarif saat ini ${money.commissionRate}%` : 'Tarif belum diatur, tidak ada potongan'}</small>
          </dd>
        </div>
        <div>
          <dt>{forAdmin ? 'Bagian pemilik (bersih)' : 'Bersih untukmu'}</dt>
          <dd className="num">{formatRupiah(money.net)}<small>Sewa kotor dikurangi komisi</small></dd>
        </div>
      </dl>
    </section>
  );
}

export function RoomsPanel({ a, title = 'Kamar' }: { a: Analytics; title?: string }) {
  const r = a.rooms;
  return (
    <section className={s.panel}>
      <h2>{title}</h2>
      <RoomDonut
        center={`${Math.round(r.occupancyRate * 100)}%`}
        sub="okupansi"
        parts={[
          { key: 'occ', label: 'Ditempati', value: r.occupied, tone: 'bottle' },
          { key: 'booked', label: 'Dipesan', value: r.booked, tone: 'kunyit' },
          { key: 'free', label: 'Tersedia', value: r.available, tone: 'leaf' },
          { key: 'fix', label: 'Perbaikan', value: r.maintenance, tone: 'bata' },
        ]}
      />
    </section>
  );
}

export function DuesPanel({ a, link }: { a: Analytics; link?: string }) {
  const { unpaid, overdue } = a.receivables;
  const Row = ({ tone, label, sub, n, amount, to }: { tone?: string; label: string; sub: string; n: number; amount: number; to?: string }) => {
    const inner = (<><span>{label}<small>{n} tagihan, {sub}</small></span><b className="num">{formatRupiah(amount)}</b></>);
    return to ? <Link to={to} data-tone={tone}>{inner}</Link> : <div data-tone={tone}>{inner}</div>;
  };
  return (
    <section className={s.panel}>
      <div className={s.panelHead}>
        <h2>Tagihan belum lunas</h2>
        {link && <Link to={link}>Lihat tagihan</Link>}
      </div>
      <div className={s.dues}>
        <Row tone={overdue.count ? 'bad' : undefined} label="Lewat jatuh tempo" sub="perlu ditagih" n={overdue.count} amount={overdue.amount} to={link ? `${link}?status=overdue` : undefined} />
        <Row label="Belum jatuh tempo" sub="masih dalam waktu" n={unpaid.count} amount={unpaid.amount} to={link ? `${link}?status=Unpaid` : undefined} />
      </div>
    </section>
  );
}

export function TrendPanel({ a }: { a: Analytics }) {
  return (
    <section className={s.panel}>
      <div className={s.panelHead}>
        <h2>Tren bulanan</h2>
        <span className={d.meta}>{a.monthly.reduce((n, m) => n + m.bookings, 0)} pengajuan sewa masuk di periode ini</span>
      </div>
      <MonthlyBars data={a.monthly} caption="Tagihan per bulan jatuh tempo dan bagian yang sudah lunas" />
    </section>
  );
}

export function OwnerHome() {
  const [months, setMonths] = useState<number>(6);
  const demo = usePublicConfig().config.payment.mode === 'demo';
  const q = useQuery({
    queryKey: ['owner', 'analytics', months],
    queryFn: () => api.owner.analytics({ from: periodFrom(months) }),
    placeholderData: keepPreviousData,
  });
  const pending = useQuery({ queryKey: ['owner', 'bookings', 'Pending'], queryFn: () => api.owner.bookings('Pending') });
  const listings = useQuery({ queryKey: ['owner', 'listings'], queryFn: api.owner.listings });
  const attention = listings.data?.listings.filter((l) => l.status === 'rejected' || l.status === 'draft') ?? [];
  const complaints = useActiveComplaintList('owner');
  const chats = useConversations('owner');
  const cs = complaints.data?.summary;

  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={d.pageTitle}>Ringkasan</h1>
          <p className={d.lede}>Uang masuk, tagihan, dan kamar dari semua kosmu.</p>
        </div>
        <PeriodSwitch value={months} onChange={setMonths} />
      </header>

      <Worklist
        items={[
          { key: 'pending', label: 'Pengajuan sewa', sub: 'menunggu jawabanmu', count: pending.data?.bookings.length, to: '/akun/pesanan?status=Pending' },
          { key: 'overdue', label: 'Tagihan menunggak', sub: 'perlu ditagih', count: q.data?.receivables.overdue.count, to: '/akun/tagihan?status=overdue', tone: 'urgent' },
          { key: 'followup', label: 'Tindak lanjut telat', sub: 'janji ke penghuni lewat', count: cs?.followUpOverdue, to: '/akun/pengaduan?status=followUpOverdue', tone: 'urgent' },
          { key: 'complaints', label: 'Pengaduan baru', sub: 'belum ditanggapi', count: cs?.open, to: '/akun/pengaduan?status=Open' },
          { key: 'chat', label: 'Pesan baru', sub: 'dari calon penyewa', count: chats.data?.conversations.reduce((n, c) => n + c.unread, 0), to: '/akun/pesan' },
        ]}
      />
      {attention.length > 0 && (
        <p className={f.info}>
          {attention.length} listing belum tayang: {attention.map((l, i) => (
            <span key={l.id}>{i > 0 && ', '}<Link to={`/akun/kos/${l.id}`}>{l.name}</Link></span>
          ))}.
        </p>
      )}

      {q.isPending ? (
        <p role="status">Memuat ringkasan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : (
        <>
          <MoneyBand a={q.data} demo={demo} />
          <div className={s.grid2}>
            <DuesPanel a={q.data} link="/akun/tagihan" />
            <RoomsPanel a={q.data} />
          </div>
          <div className={s.grid2}>
            <ComplaintDigest side="owner" />
            <MessageDigest side="owner" />
          </div>
          <TrendPanel a={q.data} />
          <PropertyTable a={q.data} />
        </>
      )}
    </>
  );
}

function PropertyTable({ a }: { a: Analytics }) {
  if (a.properties.length === 0) {
    return (
      <div className={d.empty}>
        <p>Belum ada kos atas akunmu. Daftarkan kos pertamamu; listing tayang setelah diverifikasi.</p>
        <Link className={f.buttonLamp} to="/akun/kos/baru">Tambah kos</Link>
      </div>
    );
  }
  return (
    <section className={d.section}>
      <div className={d.sectionHead}>
        <h2 className={d.sectionTitle}>Per kos</h2>
        <Link to="/akun/kos">Kelola kos & kamar</Link>
      </div>
      <div className={d.tableWrap}>
        <table className={d.table}>
          <thead>
            <tr><th>Kos</th><th className={d.right}>Ditempati</th><th className={d.right}>Tersedia</th><th className={d.right}>Uang masuk</th><th className={d.right}>Belum lunas</th></tr>
          </thead>
          <tbody>
            {a.properties.map((p) => (
              <tr key={p.id}>
                <td><Link to={`/akun/kos/${p.id}`}>{p.name}</Link><small>{p.city ?? ''}</small></td>
                <td className={d.right}>{p.occupied} / {p.rooms}</td>
                <td className={d.right}>{p.available}</td>
                <td className={d.right}>{formatRupiah(p.collected)}</td>
                <td className={d.right}>{formatRupiah(p.outstanding)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
