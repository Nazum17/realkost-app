import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import f from '../../components/form.module.css';
import { ApiError, api, type Invoice } from '../../lib/api';
import { usePublicConfig } from '../../lib/config';
import { formatDate, formatRupiah } from '../../lib/format';
import t from './Tenant.module.css';

export function invoiceState(i: Invoice): { label: string; tone: 'good' | 'bad' | 'wait' | 'neutral' } {
  if (i.status === 'Paid') return { label: i.simulated ? 'Lunas (simulasi)' : 'Lunas', tone: 'good' };
  if (i.status === 'Void') return { label: 'Dibatalkan', tone: 'neutral' };
  if (i.overdue) return { label: 'Lewat jatuh tempo', tone: 'bad' };
  return { label: 'Belum dibayar', tone: 'wait' };
}

/** Satu tagihan bulanan + tombol bayar simulasi (hanya bila server memakai mode pembayaran demo). */
export function InvoiceCard({ invoice: i, highlight = false }: { invoice: Invoice; highlight?: boolean }) {
  const qc = useQueryClient();
  const demo = usePublicConfig().config.payment.mode === 'demo';
  const state = invoiceState(i);
  const pay = useMutation({
    mutationFn: () => api.customer.payInvoice(i.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customer'] }),
  });

  return (
    <article className={t.invoice} data-tone={state.tone} data-highlight={highlight || undefined}>
      <div className={t.invoiceMain}>
        <p className={t.invoicePeriod}>
          Bulan ke-{i.period} dari {i.periods}
          <span className={t.invoiceState} data-tone={state.tone}>{state.label}</span>
        </p>
        <h3><Link to={`/kos/${i.listing.id}`}>{i.listing.name}</Link>, kamar {i.room.number ?? i.room.id}</h3>
        <p className={t.invoiceMeta}>
          {formatDate(i.periodStart)} sampai {formatDate(i.periodEnd)}
          {i.status === 'Paid' && i.paidAt
            ? `. Dibayar ${formatDate(i.paidAt)}`
            : i.status === 'Unpaid' ? `. Jatuh tempo ${formatDate(i.dueDate)}` : ''}
        </p>
      </div>
      <div className={t.invoiceSide}>
        <dl className={t.invoiceAmount}>
          {i.deposit > 0 && (
            <>
              <div><dt>Sewa</dt><dd className="num">{formatRupiah(i.rent)}</dd></div>
              <div><dt>Deposit</dt><dd className="num">{formatRupiah(i.deposit)}</dd></div>
            </>
          )}
          <div className={t.invoiceTotal}><dt>Total</dt><dd className="num">{formatRupiah(i.amount)}</dd></div>
        </dl>
        {i.status === 'Unpaid' && (
          demo ? (
            <button type="button" className={`${f.buttonLamp} ${f.small}`} onClick={() => pay.mutate()} disabled={pay.isPending}>
              {pay.isPending ? 'Memproses…' : 'Bayar (simulasi)'}
            </button>
          ) : (
            <p className={t.invoiceHint}>Pembayaran online belum aktif. Hubungi pemilik lewat chat.</p>
          )
        )}
      </div>
      {pay.isError && (
        <p className={f.alert} role="alert">{pay.error instanceof ApiError ? pay.error.message : 'Pembayaran gagal. Coba lagi.'}</p>
      )}
      {pay.isSuccess && <p className={t.paid} role="status">Tagihan bulan ke-{i.period} lunas (simulasi, tanpa uang sungguhan).</p>}
    </article>
  );
}
