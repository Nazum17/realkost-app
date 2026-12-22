import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import { api, type Invoice } from '../../lib/api';
import { usePublicConfig } from '../../lib/config';
import d from '../dashboard/Dashboard.module.css';
import { InvoiceCard } from './InvoiceCard';
import t from './Tenant.module.css';

const FILTERS = [
  { key: 'all', label: 'Semua' },
  { key: 'unpaid', label: 'Belum dibayar' },
  { key: 'overdue', label: 'Lewat jatuh tempo' },
  { key: 'paid', label: 'Lunas' },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];

const match = (i: Invoice, k: FilterKey) =>
  k === 'all' ? i.status !== 'Void'
  : k === 'unpaid' ? i.status === 'Unpaid'
  : k === 'overdue' ? i.status === 'Unpaid' && i.overdue
  : i.status === 'Paid';

/** Daftar tagihan bulanan penyewa, dengan saringan status. */
export function TenantInvoicesPage() {
  const [params, setParams] = useSearchParams();
  const filter = (FILTERS.find((x) => x.key === params.get('status'))?.key ?? 'all') as FilterKey;
  const q = useQuery({ queryKey: ['customer', 'invoices'], queryFn: () => api.customer.invoices() });
  const demo = usePublicConfig().config.payment.mode === 'demo';

  const all = q.data?.invoices ?? [];
  const shown = all.filter((i) => match(i, filter)).sort((a, b) =>
    a.status === b.status ? (a.status === 'Paid' ? b.period - a.period : a.dueDate.localeCompare(b.dueDate)) : a.status === 'Unpaid' ? -1 : 1);

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Tagihan</h1>
        <p className={d.lede}>
          Sewa dibayar per bulan. Bulan pertama ditagih bersama deposit setelah pemilik menerima pengajuanmu.
          {demo && ' Pembayaran di sini masih simulasi: tidak ada uang sungguhan yang berpindah.'}
        </p>
      </header>

      <div className={t.filters} role="tablist" aria-label="Saring tagihan">
        {FILTERS.map((x) => {
          const n = all.filter((i) => match(i, x.key)).length;
          return (
            <button key={x.key} type="button" role="tab" aria-selected={filter === x.key} onClick={() => setParams(x.key === 'all' ? {} : { status: x.key })}>
              {x.label}
              <span className="num">{n}</span>
            </button>
          );
        })}
      </div>

      {q.isPending ? (
        <p role="status">Memuat tagihan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : shown.length === 0 ? (
        <div className={d.empty}>
          <p>{all.length === 0 ? 'Belum ada tagihan. Tagihan dibuat otomatis setelah pemilik menerima pengajuan sewamu.' : 'Tidak ada tagihan dengan status ini.'}</p>
        </div>
      ) : (
        <div className={t.invoiceList}>
          {shown.map((i) => <InvoiceCard key={i.id} invoice={i} />)}
        </div>
      )}
    </>
  );
}
