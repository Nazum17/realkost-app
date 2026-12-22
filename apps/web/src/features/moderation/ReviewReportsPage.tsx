import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api, type ReviewReport } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { REPORT_REASON } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';
import styles from './Moderation.module.css';

type Status = 'open' | 'resolved' | 'dismissed';
const TABS: { value: Status; label: string }[] = [
  { value: 'open', label: 'Perlu ditinjau' },
  { value: 'resolved', label: 'Ulasan disembunyikan' },
  { value: 'dismissed', label: 'Laporan ditolak' },
];

export function ReviewReportsPage() {
  const [status, setStatus] = useState<Status>('open');
  const q = useQuery({ queryKey: ['moderation', 'reports', status], queryFn: () => api.moderation.reports(status) });
  const [active, setActive] = useState<ReviewReport | null>(null);

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Laporan ulasan</h1>
        <p className={d.lede}>Sembunyikan ulasan yang berisi spam, data pribadi, atau kata kasar. Isi ulasan tidak pernah diedit; yang bisa diubah hanya tampil atau tidaknya.</p>
      </header>
      <div className={`${styles.tabs} scroll-hint`} role="tablist" aria-label="Status laporan">
        {TABS.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={status === t.value} onClick={() => setStatus(t.value)}>{t.label}</button>
        ))}
      </div>
      {q.isPending ? (
        <p role="status">Memuat laporan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : q.data.reports.length === 0 ? (
        <div className={d.empty}><p>Tidak ada laporan di kelompok ini.</p></div>
      ) : (
        <ul className={styles.reports}>
          {q.data.reports.map((r) => (
            <li key={r.id} className={styles.report}>
              <div className={styles.reportHead}>
                <StatusBadge label={REPORT_REASON[r.reason]} tone={status === 'open' ? 'wait' : 'neutral'} />
                <span className={d.meta}>
                  Dilaporkan {r.reporterType === 'owner' ? 'pemilik' : 'penyewa'} pada {formatDate(r.createdAt)}
                  {r.reportCount > 1 && `, total ${r.reportCount} laporan`}
                </span>
              </div>
              <blockquote className={styles.reviewQuote}>
                <span aria-label={`Rating ${r.review.rating} dari 5`}>{'★'.repeat(r.review.rating)}</span>
                {r.review.comment ?? <i>Tanpa komentar</i>}
              </blockquote>
              <p className={d.meta}>Di <Link to={`/kos/${r.listing.id}`}>{r.listing.name}</Link>{r.details && `. Penjelasan pelapor: "${r.details}"`}</p>
              {status === 'open' ? (
                <div><button type="button" className={`${f.button} ${f.small}`} onClick={() => setActive(r)}>Tinjau</button></div>
              ) : (
                r.resolutionNote && <p className={styles.resolution}>Keputusan: {r.resolutionNote}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      <ResolveDialog report={active} onClose={() => setActive(null)} />
    </>
  );
}

function ResolveDialog({ report, onClose }: { report: ReviewReport | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [action, setAction] = useState<'hide_review' | 'dismiss'>('hide_review');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!report) return;
    if (note.trim().length < 10) return setError('Tulis catatan keputusan minimal 10 karakter.');
    setBusy(true);
    setError(null);
    try {
      await api.moderation.resolveReport(report.id, { action, note: note.trim() });
      await qc.invalidateQueries({ queryKey: ['moderation'] });
      setNote('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan keputusan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={report !== null} title="Putuskan laporan" onClose={onClose}>
      <form className={f.form} onSubmit={submit}>
        <div className={f.segmented}>
          <label>
            <input type="radio" name="act" checked={action === 'hide_review'} onChange={() => setAction('hide_review')} />
            <b>Sembunyikan ulasan</b>
            <span>Melanggar aturan</span>
          </label>
          <label>
            <input type="radio" name="act" checked={action === 'dismiss'} onChange={() => setAction('dismiss')} />
            <b>Tolak laporan</b>
            <span>Ulasan tetap tampil</span>
          </label>
        </div>
        <label className={f.field}>
          <span className={f.label}>Catatan keputusan</span>
          <textarea className={f.input} rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} style={{ font: 'inherit', resize: 'vertical' }} />
          <span className={error ? f.error : f.hint}>{error ?? 'Tercatat di audit log dan terlihat oleh pemilik bila ulasan disembunyikan.'}</span>
        </label>
        <div className={styles.dialogActions}>
          <button type="button" className={f.buttonGhost} onClick={onClose}>Batal</button>
          <button type="submit" className={action === 'hide_review' ? f.buttonDanger : f.button} disabled={busy}>
            {busy ? 'Menyimpan…' : action === 'hide_review' ? 'Sembunyikan' : 'Tolak laporan'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
