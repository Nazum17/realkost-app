import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import { api, type ListingStatus } from '../../lib/api';
import { formatDate } from '../../lib/format';
import d from '../dashboard/Dashboard.module.css';
import styles from './Moderation.module.css';

const TABS: { value: ListingStatus; label: string }[] = [
  { value: 'pending_review', label: 'Menunggu verifikasi' },
  { value: 'rejected', label: 'Perlu perbaikan' },
  { value: 'approved', label: 'Tayang' },
  { value: 'suspended', label: 'Ditangguhkan' },
];

/** Lama menunggu dalam bahasa manusia, untuk memprioritaskan antrean. */
function waited(iso: string | null) {
  if (!iso) return '–';
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (h < 1) return 'baru saja';
  if (h < 24) return `${h} jam`;
  return `${Math.floor(h / 24)} hari`;
}

export function ModerationQueuePage() {
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as ListingStatus | null) ?? 'pending_review';
  const summary = useQuery({ queryKey: ['moderation', 'summary'], queryFn: api.moderation.summary });
  const q = useQuery({ queryKey: ['moderation', 'listings', status], queryFn: () => api.moderation.listings({ status }) });

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Verifikasi listing</h1>
        <p className={d.lede}>
          Periksa kelengkapan, kewajaran harga, dan keaslian foto sebelum listing tayang. Yang paling lama menunggu ada di atas.
          Setiap keputusan tercatat di audit log atas namamu.
        </p>
      </header>

      <div className={`${styles.tabs} scroll-hint`} role="tablist" aria-label="Status listing">
        {TABS.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={status === t.value}
            onClick={() => setParams(t.value === 'pending_review' ? {} : { status: t.value })}>
            {t.label}
            <span className="num">{summary.data?.listings[t.value] ?? 0}</span>
          </button>
        ))}
      </div>

      {q.isPending ? (
        <p role="status">Memuat antrean…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : q.data.listings.length === 0 ? (
        <div className={d.empty}><p>{status === 'pending_review' ? 'Antrean kosong. Tidak ada listing yang menunggu verifikasi.' : 'Tidak ada listing di kelompok ini.'}</p></div>
      ) : (
        <div className={d.tableWrap}>
          <table className={d.table}>
            <thead>
              <tr>
                <th>Listing</th>
                <th>Pemilik</th>
                <th className={d.right}>Kamar / foto</th>
                <th>{status === 'pending_review' ? 'Menunggu' : 'Diputuskan'}</th>
              </tr>
            </thead>
            <tbody>
              {q.data.listings.map((l) => (
                <tr key={l.id}>
                  <td>
                    <Link to={`/admin/moderasi/${l.id}`}><b>{l.name}</b></Link>
                    <small>
                      {[l.district, l.city].filter(Boolean).join(', ')}
                      {l.previousRejections > 0 && `, pernah ditolak ${l.previousRejections}×`}
                    </small>
                  </td>
                  <td>{l.ownerName}</td>
                  <td className={d.right}>{l.rooms} / {l.photos}</td>
                  <td>
                    {status === 'pending_review' ? <b className={styles.wait}>{waited(l.submittedAt)}</b> : l.reviewedAt ? formatDate(l.reviewedAt) : '–'}
                    {l.moderationNote && <small>{l.moderationNote}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
