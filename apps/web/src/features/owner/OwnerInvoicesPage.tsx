import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import { api, type Invoice, type InvoiceStatus } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import d from '../dashboard/Dashboard.module.css';
import s from '../dashboard/Insight.module.css';
import { invoiceState } from '../tenant/InvoiceCard';

type Filter = InvoiceStatus | 'overdue' | '';
const STATUS: { value: Filter; label: string }[] = [
  { value: '', label: 'Semua status' },
  { value: 'overdue', label: 'Lewat jatuh tempo' },
  { value: 'Unpaid', label: 'Belum dibayar' },
  { value: 'Paid', label: 'Lunas' },
  { value: 'Void', label: 'Dibatalkan' },
];

/** Tagihan bulanan semua penyewa di kos milik pemilik, dengan komisi dan bagian bersihnya. */
export function OwnerInvoicesPage() {
  const [params, setParams] = useSearchParams();
  const status = (STATUS.find((x) => x.value === params.get('status'))?.value ?? '') as Filter;
  const listingId = params.get('listingId') ?? '';
  const bookingId = params.get('bookingId') ?? '';
  const listings = useQuery({ queryKey: ['owner', 'listings'], queryFn: api.owner.listings });
  const q = useQuery({
    queryKey: ['owner', 'invoices', status, listingId],
    queryFn: () => api.owner.invoices({ status: status || undefined, listingId: listingId || undefined }),
    placeholderData: keepPreviousData,
  });
  // Terbaru di atas: jatuh tempo paling akhir lebih dulu.
  const rows = (q.data?.invoices ?? [])
    .filter((i) => !bookingId || i.bookingId === bookingId)
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate) || a.bookingId.localeCompare(b.bookingId));
  const update = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    next.delete('bookingId');
    setParams(next);
  };
  const sum = (pick: (i: Invoice) => number) => rows.reduce((n, i) => n + pick(i), 0);

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Tagihan</h1>
        <p className={d.lede}>Tagihan sewa bulanan dari semua penyewa. Komisi hanya dihitung dari sewa, bukan deposit.</p>
      </header>

      <div className={s.filters}>
        <select aria-label="Status tagihan" value={status} onChange={(e) => update('status', e.target.value)}>
          {STATUS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
        <select aria-label="Kos" value={listingId} onChange={(e) => update('listingId', e.target.value)}>
          <option value="">Semua kos</option>
          {listings.data?.listings.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        {bookingId && <button type="button" className={s.pill} onClick={() => update('bookingId', '')}>Pesanan {bookingId} ✕</button>}
      </div>

      {q.isPending ? (
        <p role="status">Memuat tagihan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <div className={d.empty}><p>Tidak ada tagihan untuk saringan ini.</p></div>
      ) : (
        <>
          <dl className={s.kpis}>
            <div><dt>Jumlah tagihan</dt><dd className="num">{rows.length}</dd></div>
            <div><dt>Nilai tagihan</dt><dd className="num">{formatRupiah(sum((i) => i.amount))}</dd></div>
            <div><dt>Komisi</dt><dd className="num">{formatRupiah(sum((i) => i.commission ?? 0))}</dd></div>
            <div><dt>Bersih (lunas)</dt><dd className="num">{formatRupiah(sum((i) => i.net ?? 0))}</dd></div>
          </dl>
          {rows.some((i) => i.status === 'Paid' && i.commissionRate == null) && (
            <p className={s.note}>Tanda "-" di kolom komisi: tarif komisi platform belum diatur saat tagihan itu lunas, jadi tidak ada potongan.</p>
          )}
          <div className={d.tableWrap}>
            <table className={d.table}>
              <thead>
                <tr><th>Penyewa</th><th>Bulan sewa</th><th>Jatuh tempo</th><th>Status</th><th className={d.right}>Jumlah</th><th className={d.right}>Komisi</th><th className={d.right}>Bersih</th></tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const st = invoiceState(i);
                  return (
                    <tr key={i.id}>
                      <td>{i.tenant?.name ?? '-'}<small>{i.listing.name}, kamar {i.room.number ?? i.room.id}</small></td>
                      <td className={s.nowrap}>Ke-{i.period} dari {i.periods}<small>Pesanan {i.bookingId}</small></td>
                      <td className={s.nowrap}>{formatDate(i.dueDate)}{i.paidAt && <small>Lunas {formatDate(i.paidAt)}</small>}</td>
                      <td><span className={s.pill} data-tone={st.tone}>{st.label}</span></td>
                      <td className={d.right}>{formatRupiah(i.amount)}{i.deposit > 0 && <small>termasuk deposit {formatRupiah(i.deposit)}</small>}</td>
                      <td className={d.right}>
                        {i.status !== 'Paid' ? '-' : i.commissionRate == null ? <span title="Tarif komisi belum diatur">-</span> : <>{formatRupiah(i.commission ?? 0)}<small>{i.commissionRate}%</small></>}
                      </td>
                      <td className={d.right}>{i.net == null ? '-' : formatRupiah(i.net)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
