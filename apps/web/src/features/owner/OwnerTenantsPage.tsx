import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import { api, type OwnerTenant } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import { BOOKING_STATUS } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';
import s from '../dashboard/Insight.module.css';

const tone = (t: OwnerTenant) => (t.status === 'Active' ? 'good' : t.status === 'Confirmed' ? 'info' : 'wait');

/** Penghuni (Aktif), calon penghuni (Terkonfirmasi), dan yang menunggu bayar, beserta tagihannya. */
export function OwnerTenantsPage() {
  const q = useQuery({ queryKey: ['owner', 'tenants'], queryFn: api.owner.tenants });
  const list = q.data?.tenants ?? [];
  const active = list.filter((t) => t.status === 'Active').length;
  const overdue = list.filter((t) => t.invoices.overdue > 0).length;

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Penghuni</h1>
        <p className={d.lede}>Siapa yang menempati kamarmu, sampai kapan, dan bagaimana tagihannya.</p>
      </header>

      {q.isPending ? (
        <p role="status">Memuat penghuni…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : list.length === 0 ? (
        <div className={d.empty}><p>Belum ada penghuni. Penyewa muncul di sini setelah kamu menerima pengajuan sewa.</p></div>
      ) : (
        <>
          <dl className={s.kpis}>
            <div><dt>Sedang tinggal</dt><dd className="num">{active}</dd></div>
            <div><dt>Akan masuk / menunggu bayar</dt><dd className="num">{list.length - active}</dd></div>
            <div data-tone={overdue ? 'bad' : undefined}><dt>Punya tagihan telat</dt><dd className="num">{overdue}</dd></div>
            <div><dt>Total belum lunas</dt><dd className="num">{formatRupiah(list.reduce((n, t) => n + t.outstanding, 0))}</dd></div>
          </dl>
          <div className={d.tableWrap}>
            <table className={d.table}>
              <thead>
                <tr><th>Penyewa</th><th>Kos / kamar</th><th>Masa sewa</th><th>Status</th><th>Tagihan</th><th className={d.right}>Belum lunas</th><th /></tr>
              </thead>
              <tbody>
                {list.map((t) => (
                  <tr key={t.bookingId}>
                    <td>{t.tenant.name}<small>{t.tenant.phone ?? 'Nomor tidak dicantumkan'}</small></td>
                    <td>{t.listing.name}<small>Kamar {t.room.number ?? t.room.id}</small></td>
                    <td>{formatDate(t.startDate)}<small>sampai {formatDate(t.endDate)} ({t.months} bln)</small></td>
                    <td><span className={s.pill} data-tone={tone(t)}>{BOOKING_STATUS[t.status].label}</span></td>
                    <td>
                      {t.invoices.paid} lunas, {t.invoices.unpaid} belum
                      {t.invoices.overdue > 0 ? <small style={{ color: 'var(--c-danger)' }}>{t.invoices.overdue} lewat jatuh tempo</small>
                        : t.nextDue ? <small>Berikutnya {formatDate(t.nextDue)}</small> : null}
                    </td>
                    <td className={d.right}>{formatRupiah(t.outstanding)}</td>
                    <td className={d.right}><Link to={`/akun/tagihan?bookingId=${t.bookingId}`}>Tagihan</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
