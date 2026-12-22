import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api, type OwnerReview, type ReportReason } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { REPORT_REASON } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';
import styles from './Owner.module.css';

export function OwnerReviewsPage() {
  const q = useQuery({ queryKey: ['owner', 'reviews'], queryFn: api.owner.reviews });
  const [reporting, setReporting] = useState<OwnerReview | null>(null);
  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Ulasan penyewa</h1>
        <p className={d.lede}>Balasanmu tampil di bawah ulasan dan hanya bisa dikirim sekali. Ulasan yang melanggar aturan bisa dilaporkan ke moderator.</p>
      </header>
      {q.isPending ? (
        <p role="status">Memuat ulasan…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : q.data.reviews.length === 0 ? (
        <div className={d.empty}><p>Belum ada ulasan. Ulasan muncul setelah penyewa menyelesaikan masa sewanya.</p></div>
      ) : (
        <ul className={styles.reviewList}>
          {q.data.reviews.map((r) => <ReviewRow key={r.id} review={r} onReport={() => setReporting(r)} />)}
        </ul>
      )}
      <ReportDialog review={reporting} onClose={() => setReporting(null)} />
    </>
  );
}

function ReviewRow({ review: r, onReport }: { review: OwnerReview; onReport: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reply(e: React.FormEvent) {
    e.preventDefault();
    if (text.trim().length < 2) return setError('Tulis balasan minimal 2 karakter.');
    setBusy(true);
    setError(null);
    try {
      await api.owner.replyReview(r.id, text.trim());
      await qc.invalidateQueries({ queryKey: ['owner', 'reviews'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim balasan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={styles.reviewRow}>
      <div className={styles.reviewHead}>
        <b>{r.author}</b>
        <span className={styles.reviewStars} aria-label={`Rating ${r.rating} dari 5`}>{'★'.repeat(r.rating)}<span>{'★'.repeat(5 - r.rating)}</span></span>
        <span className={d.meta}>{r.listing.name}, {formatDate(r.date)}</span>
        {r.status === 'hidden' && <StatusBadge label="Disembunyikan moderator" tone="bad" />}
      </div>
      {r.comment && <p>{r.comment}</p>}
      {r.status === 'hidden' && r.moderationNote && <p className={styles.note}>{r.moderationNote}</p>}
      {r.ownerReply ? (
        <>
          <blockquote className={styles.reply}><b>Balasanmu</b>{r.ownerReply.text}</blockquote>
          {/* Ulasan yang sudah dibalas tetap bisa dilaporkan (API mengizinkan). */}
          {r.status !== 'hidden' && (
            <div className={d.rowActions} style={{ justifyContent: 'flex-start' }}>
              <button type="button" className={styles.linkButton} onClick={onReport}>Laporkan</button>
            </div>
          )}
        </>
      ) : open ? (
        <form onSubmit={reply} className={styles.replyForm}>
          <textarea className={f.input} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Balasan" style={{ font: 'inherit', resize: 'vertical' }} />
          {error && <p className={f.error}>{error}</p>}
          <div className={d.rowActions} style={{ justifyContent: 'flex-start' }}>
            <button type="submit" className={`${f.button} ${f.small}`} disabled={busy}>{busy ? 'Mengirim…' : 'Kirim balasan'}</button>
            <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={() => setOpen(false)}>Batal</button>
          </div>
        </form>
      ) : (
        <div className={d.rowActions} style={{ justifyContent: 'flex-start' }}>
          <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={() => setOpen(true)}>Balas</button>
          <button type="button" className={styles.linkButton} onClick={onReport}>Laporkan</button>
        </div>
      )}
    </li>
  );
}

export function ReportDialog({ review, onClose, as = 'owner' }: { review: { id: string } | null; onClose: () => void; as?: 'owner' | 'customer' }) {
  const [reason, setReason] = useState<ReportReason>('spam');
  const [details, setDetails] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!review) return;
    setBusy(true);
    setMsg(null);
    try {
      const body = { reason, details: details.trim() || null };
      await (as === 'owner' ? api.owner.reportReview(review.id, body) : api.customer.reportReview(review.id, body));
      setMsg({ ok: true, text: 'Laporan terkirim. Tim moderasi akan meninjaunya.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Gagal mengirim laporan.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={review !== null} title="Laporkan ulasan" onClose={() => { setMsg(null); setDetails(''); onClose(); }}>
      {msg?.ok ? (
        <>
          <p className={f.success}>{msg.text}</p>
          <div><button type="button" className={f.button} onClick={onClose}>Tutup</button></div>
        </>
      ) : (
        <form className={f.form} onSubmit={submit}>
          <fieldset className={styles.fieldset}>
            <legend className={f.label}>Alasan</legend>
            {(Object.keys(REPORT_REASON) as ReportReason[]).map((k) => (
              <label key={k} className={f.check}>
                <input type="radio" name="reason" checked={reason === k} onChange={() => setReason(k)} /> {REPORT_REASON[k]}
              </label>
            ))}
          </fieldset>
          <label className={f.field}>
            <span className={f.label}>Penjelasan {reason !== 'other' && <span className={f.optional}>(opsional)</span>}</span>
            <textarea className={f.input} rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} style={{ font: 'inherit', resize: 'vertical' }} />
          </label>
          {msg && <p className={f.alert} role="alert">{msg.text}</p>}
          <div className={styles.dialogActions}>
            <button type="button" className={f.buttonGhost} onClick={onClose}>Batal</button>
            <button type="submit" className={f.button} disabled={busy}>{busy ? 'Mengirim…' : 'Kirim laporan'}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
