/**
 * Dasbor Super Admin: ringkasan platform, properti, transaksi, dan komisi.
 * Semua angka dari API (database). Persentase komisi tidak pernah diisi aplikasi; "belum diatur" sampai Super Admin mengisinya.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Dialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import { Field } from '../../components/Field';
import f from '../../components/form.module.css';
import { api, ApiError, type Analytics, type ListingStatus } from '../../lib/api';
import { usePublicConfig } from '../../lib/config';
import { formatDate, formatRupiah } from '../../lib/format';
import { LISTING_STATUS } from '../../lib/labels';
import { useAuth } from '../auth/auth';
import d from '../dashboard/Dashboard.module.css';
import s from '../dashboard/Insight.module.css';
import { DuesPanel, MoneyBand, periodFrom, PeriodSwitch, RoomsPanel, TrendPanel } from '../owner/OwnerHome';
import { invoiceState } from '../tenant/InvoiceCard';
import { ComplaintDigest, useActiveComplaintList, Worklist } from '../dashboard/Worklist';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Terjadi kesalahan. Coba lagi.');

function useAnalytics(months: number) {
  return useQuery({
    queryKey: ['admin', 'analytics', months],
    queryFn: () => api.admin.analytics({ from: periodFrom(months) }),
    placeholderData: keepPreviousData,
  });
}

function CommissionNotice({ a }: { a: Analytics }) {
  if (a.money.commissionConfigured) return null;
  return (
    <p className={s.note}>
      Tarif komisi platform belum diatur, jadi tidak ada potongan dari pembayaran penyewa. <Link to="/admin/komisi">Lihat pengaturan komisi</Link>
    </p>
  );
}

// ---------------------------------------------------------------- ringkasan

export function AdminHome() {
  const [months, setMonths] = useState<number>(6);
  const demo = usePublicConfig().config.payment.mode === 'demo';
  const q = useAnalytics(months);
  const stats = useQuery({ queryKey: ['admin', 'stats'], queryFn: api.admin.stats });
  const moderation = useQuery({ queryKey: ['admin', 'moderation', 'summary'], queryFn: api.moderation.summary });
  const st = stats.data?.stats;
  const complaints = useActiveComplaintList('admin');
  const cs = complaints.data?.summary;

  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={d.pageTitle}>Ringkasan platform</h1>
          <p className={d.lede}>Uang, tagihan, dan kamar dari semua kos di RealKost.</p>
        </div>
        <PeriodSwitch value={months} onChange={setMonths} />
      </header>

      <Worklist
        items={[
          { key: 'verify', label: 'Listing menunggu', sub: 'perlu diverifikasi', count: moderation.data ? (moderation.data.listings.pending_review ?? 0) : undefined, to: '/admin/moderasi' },
          { key: 'reports', label: 'Laporan ulasan', sub: 'belum diperiksa', count: moderation.data?.openReviewReports, to: '/admin/ulasan' },
          { key: 'followup', label: 'Tindak lanjut telat', sub: 'janji pemilik lewat', count: cs?.followUpOverdue, to: '/admin/pengaduan?status=followUpOverdue', tone: 'urgent' },
          { key: 'complaints', label: 'Pengaduan aktif', sub: 'baru atau diproses', count: cs ? cs.open + cs.inProgress : undefined, to: '/admin/pengaduan?status=active' },
          { key: 'overdue', label: 'Tagihan menunggak', sub: 'di seluruh platform', count: q.data?.receivables.overdue.count, to: '/admin/transaksi?status=overdue', tone: 'urgent' },
        ]}
      />

      <dl className={s.kpis} aria-busy={stats.isPending}>
        <div><dt>Penyewa</dt><dd className="num">{st?.customers ?? '–'}</dd></div>
        <div><dt>Pemilik kos</dt><dd className="num">{st?.owners ?? '–'}</dd></div>
        <div><dt>Kos terdaftar</dt><dd className="num">{st?.listings ?? '–'}<small> {st ? `${st.bookings} pesanan` : ''}</small></dd></div>
        <div data-tone={st?.suspendedAccounts ? 'bad' : undefined}><dt>Akun ditangguhkan</dt><dd className="num">{st?.suspendedAccounts ?? '–'}</dd></div>
      </dl>

      {q.isPending ? (
        <p role="status">Memuat ringkasan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : (
        <>
          <CommissionNotice a={q.data} />
          <MoneyBand a={q.data} demo={demo} forAdmin />
          <div className={s.grid2}>
            <DuesPanel a={q.data} link="/admin/transaksi" />
            <RoomsPanel a={q.data} title="Kamar di seluruh platform" />
          </div>
          <ComplaintDigest side="admin" limit={5} />
          <TrendPanel a={q.data} />
          <TopProperties a={q.data} />
        </>
      )}
    </>
  );
}

function TopProperties({ a }: { a: Analytics }) {
  const top = [...a.properties].sort((x, y) => y.collected - x.collected || y.outstanding - x.outstanding).slice(0, 6);
  if (top.length === 0) return null;
  return (
    <section className={d.section}>
      <div className={d.sectionHead}>
        <h2 className={d.sectionTitle}>Kos dengan uang masuk terbesar</h2>
        <Link to="/admin/properti">Semua properti</Link>
      </div>
      <PropertyTable rows={top} />
    </section>
  );
}

// ---------------------------------------------------------------- properti

function PropertyTable({ rows }: { rows: Analytics['properties'] }) {
  return (
    <div className={d.tableWrap}>
      <table className={d.table}>
        <thead>
          <tr><th>Kos</th><th>Pemilik</th><th>Status</th><th className={d.right}>Ditempati</th><th className={d.right}>Uang masuk</th><th className={d.right}>Belum lunas</th></tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const st = LISTING_STATUS[p.status as ListingStatus];
            return (
              <tr key={p.id}>
                <td><Link to={`/admin/moderasi/${p.id}`}>{p.name}</Link><small>{p.city ?? ''}</small></td>
                <td><Link to={`/admin/pengguna/owner/${p.ownerId}`}>{p.ownerName}</Link></td>
                <td><span className={s.pill} data-tone={p.archived ? 'wait' : st?.tone}>{p.archived ? 'Diarsipkan pemilik' : st?.label ?? p.status}</span></td>
                <td className={d.right}>{p.occupied} / {p.rooms}</td>
                <td className={d.right}>{formatRupiah(p.collected)}</td>
                <td className={d.right}>{formatRupiah(p.outstanding)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AdminPropertiesPage() {
  const [months, setMonths] = useState<number>(12);
  const [status, setStatus] = useState<'' | ListingStatus>('');
  const [query, setQuery] = useState('');
  const q = useAnalytics(months);
  const needle = query.trim().toLowerCase();
  const rows = (q.data?.properties ?? []).filter((p) =>
    (!status || p.status === status)
    && (!needle || p.name.toLowerCase().includes(needle) || p.ownerName.toLowerCase().includes(needle) || (p.city ?? '').toLowerCase().includes(needle)));

  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={d.pageTitle}>Properti</h1>
          <p className={d.lede}>Semua kos beserta pemilik, status tayang, hunian, dan uang masuknya. Buka nama kos untuk menyetujui, menolak, atau menangguhkan.</p>
        </div>
        <PeriodSwitch value={months} onChange={setMonths} />
      </header>
      <div className={s.filters}>
        <select aria-label="Status listing" value={status} onChange={(e) => setStatus(e.target.value as '' | ListingStatus)}>
          <option value="">Semua status</option>
          {(Object.keys(LISTING_STATUS) as ListingStatus[]).map((k) => <option key={k} value={k}>{LISTING_STATUS[k].label}</option>)}
        </select>
        <input type="search" aria-label="Cari kos, pemilik, atau kota" placeholder="Cari kos, pemilik, kota" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {q.isPending ? (
        <p role="status">Memuat properti…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <div className={d.empty}><p>Tidak ada kos yang cocok dengan saringan ini.</p></div>
      ) : (
        <>
          <p className={d.meta}>{rows.length} kos. Uang masuk dihitung {formatDate(q.data.period.from)} sampai {formatDate(q.data.period.to)}.</p>
          <PropertyTable rows={rows} />
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- transaksi

const TX_STATUS = [
  { value: '', label: 'Semua status' },
  { value: 'Paid', label: 'Lunas' },
  { value: 'Unpaid', label: 'Belum dibayar' },
  { value: 'overdue', label: 'Lewat jatuh tempo' },
  { value: 'Void', label: 'Dibatalkan' },
];

export function AdminTransactionsPage() {
  const [params, setParams] = useSearchParams();
  const read = (k: string) => params.get(k) ?? '';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const filter = {
    status: read('status') || undefined,
    from: read('from') || undefined,
    to: read('to') || undefined,
    ownerId: read('ownerId') || undefined,
    customerId: read('customerId') || undefined,
    page,
  };
  const q = useQuery({
    queryKey: ['admin', 'transactions', filter],
    queryFn: () => api.admin.transactions(filter),
    placeholderData: keepPreviousData,
  });
  const update = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next);
  };
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const first = q.data?.transactions[0];

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Transaksi</h1>
        <p className={d.lede}>Semua tagihan sewa bulanan di platform. Pembayaran terbaru di atas; tagihan mendatang yang belum dibayar di akhir. Saringan tanggal memakai jatuh tempo.</p>
      </header>

      <div className={s.filters}>
        <select aria-label="Status tagihan" value={read('status')} onChange={(e) => update('status', e.target.value)}>
          {TX_STATUS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
        <label className={d.meta}>Dari <input type="date" value={read('from')} onChange={(e) => update('from', e.target.value)} /></label>
        <label className={d.meta}>Sampai <input type="date" value={read('to')} onChange={(e) => update('to', e.target.value)} /></label>
        {filter.ownerId && (
          <button type="button" className={s.pill} onClick={() => update('ownerId', '')}>Pemilik: {first?.owner.id === filter.ownerId ? first.owner.name : filter.ownerId} ✕</button>
        )}
        {filter.customerId && (
          <button type="button" className={s.pill} onClick={() => update('customerId', '')}>Penyewa: {first?.tenant.id === filter.customerId ? first.tenant.name : filter.customerId} ✕</button>
        )}
      </div>

      {q.isPending ? (
        <p role="status">Memuat transaksi…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : q.data.total === 0 ? (
        <div className={d.empty}><p>Tidak ada transaksi untuk saringan ini.</p></div>
      ) : (
        <>
          <dl className={s.kpis}>
            <div><dt>Jumlah tagihan</dt><dd className="num">{q.data.total}</dd></div>
            <div><dt>Nilai tagihan</dt><dd className="num">{formatRupiah(q.data.totals.amount)}</dd></div>
            <div><dt>Komisi platform</dt><dd className="num">{formatRupiah(q.data.totals.commission)}</dd></div>
            <div><dt>Halaman</dt><dd className="num">{page} <small>dari {pages}</small></dd></div>
          </dl>
          <div className={d.tableWrap}>
            <table className={d.table}>
              <thead>
                <tr><th>Penyewa</th><th>Pemilik</th><th>Bulan sewa</th><th>Jatuh tempo</th><th>Status</th><th className={d.right}>Jumlah</th><th className={d.right}>Komisi</th></tr>
              </thead>
              <tbody>
                {q.data.transactions.map((t) => {
                  const st = invoiceState(t);
                  return (
                    <tr key={t.id}>
                      <td><Link to={`/admin/pengguna/customer/${t.tenant.id}`}>{t.tenant.name}</Link><small>{t.listing.name}, kamar {t.room.number ?? t.room.id}</small></td>
                      <td><Link to={`/admin/pengguna/owner/${t.owner.id}`}>{t.owner.name}</Link></td>
                      <td className={s.nowrap}>Ke-{t.period} dari {t.periods}<small>Pesanan {t.bookingId}</small></td>
                      <td className={s.nowrap}>{formatDate(t.dueDate)}{t.paidAt && <small>Lunas {formatDate(t.paidAt)}</small>}</td>
                      <td><span className={s.pill} data-tone={st.tone}>{st.label}</span></td>
                      <td className={d.right}>{formatRupiah(t.amount)}{t.deposit > 0 && <small>termasuk deposit</small>}</td>
                      <td className={d.right}>
                        {t.status !== 'Paid' ? '-' : t.commissionRate == null ? <span title="Tarif komisi belum diatur saat lunas">-</span> : <>{formatRupiah(t.commission ?? 0)}<small>{t.commissionRate}%</small></>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={s.pager}>
            <span className={d.meta}>{q.data.total} tagihan</span>
            <span className={d.rowActions}>
              <button className={`${f.buttonGhost} ${f.small}`} disabled={page <= 1} onClick={() => update('page', String(page - 1))}>Sebelumnya</button>
              <button className={`${f.buttonGhost} ${f.small}`} disabled={page >= pages} onClick={() => update('page', String(page + 1))}>Berikutnya</button>
            </span>
          </div>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- komisi

export function AdminCommissionPage() {
  const { account } = useAuth();
  const isSuper = account?.role === 'super_admin';
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'commission'], queryFn: api.admin.commission });
  const [value, setValue] = useState('');
  const [confirm, setConfirm] = useState<number | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (rate: number | null) => api.admin.setCommission(rate),
    onSuccess: (c) => {
      setDone(c.configured ? `Tarif komisi sekarang ${c.rate}%.` : 'Tarif komisi dikosongkan. Tidak ada potongan.');
      setValue('');
      setConfirm(undefined);
      qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => { setError(errorText(e)); setConfirm(undefined); },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    const n = Number(value.replace(',', '.'));
    if (value.trim() === '' || !Number.isFinite(n) || n < 0 || n > 50) return setError('Isi angka 0 sampai 50.');
    if (Math.round(n * 100) !== n * 100) return setError('Maksimal dua angka di belakang koma.');
    setConfirm(n);
  }

  const c = q.data;
  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Komisi platform</h1>
        <p className={d.lede}>Persentase yang dipotong dari sewa setiap kali tagihan lunas. Deposit tidak pernah dikenai komisi.</p>
      </header>

      {q.isPending ? (
        <p role="status">Memuat pengaturan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : (
        <section className={s.panel}>
          <div className={s.panelHead}>
            <h2>Tarif saat ini</h2>
            <span className={s.pill} data-tone={c!.configured ? 'good' : 'wait'}>{c!.configured ? 'Berlaku' : 'Belum diatur'}</span>
          </div>
          <p className={s.bigValue}>{c!.configured ? `${c!.rate}%` : 'Belum diatur'}</p>
          <p className={d.meta}>
            {c!.updatedBy ? `Terakhir diubah oleh ${c!.updatedBy}, ${formatDate(c!.updatedAt!)}.` : 'Belum pernah diubah.'}
            {' '}Tarif berlaku untuk tagihan yang lunas setelah disimpan; tagihan yang sudah lunas tidak berubah.
          </p>
          {isSuper ? (
            <form className={s.rateForm} onSubmit={submit} noValidate>
              <Field label="Tarif baru (%)" inputMode="decimal" placeholder="contoh 5" value={value} onChange={(e) => setValue(e.target.value)} hint="Angka 0 sampai 50, maksimal dua angka di belakang koma." />
              <div className={d.rowActions}>
                <button className={f.buttonLamp} type="submit" disabled={save.isPending}>Simpan tarif</button>
                {c!.configured && (
                  <button className={f.buttonGhost} type="button" disabled={save.isPending} onClick={() => { setError(null); setDone(null); setConfirm(null); }}>Kosongkan tarif</button>
                )}
              </div>
            </form>
          ) : (
            <p className={f.info}>Hanya Super Admin yang bisa mengubah tarif komisi.</p>
          )}
          {error && <p className={f.alert} role="alert">{error}</p>}
          {done && <p className={f.success} role="status">{done}</p>}
        </section>
      )}

      <Dialog open={confirm !== undefined} title={confirm === null ? 'Kosongkan tarif komisi?' : `Pakai tarif ${confirm}%?`} onClose={() => setConfirm(undefined)}>
        <p>
          {confirm === null
            ? 'Tagihan yang lunas setelah ini tidak dikenai komisi.'
            : `Setiap tagihan yang lunas setelah ini dipotong ${confirm}% dari sewanya. Tagihan yang sudah lunas tidak berubah.`}
        </p>
        <div className={d.rowActions}>
          <button className={f.buttonLamp} type="button" disabled={save.isPending} onClick={() => save.mutate(confirm ?? null)}>
            {confirm === null ? 'Kosongkan tarif' : 'Simpan tarif'}
          </button>
          <button className={f.buttonGhost} type="button" onClick={() => setConfirm(undefined)}>Batal</button>
        </div>
      </Dialog>
    </>
  );
}
