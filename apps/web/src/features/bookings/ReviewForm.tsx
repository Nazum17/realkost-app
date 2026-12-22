import { useId, useState } from 'react';
import f from '../../components/form.module.css';
import { api } from '../../lib/api';
import styles from './Booking.module.css';

const LABELS = ['', 'Sangat buruk', 'Kurang', 'Cukup', 'Baik', 'Sangat baik'];

/** Ulasan hanya muncul untuk booking yang selesai (server yang menentukan canReview). */
export function ReviewForm({ bookingId, onDone }: { bookingId: string; onDone: () => void }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!rating) return setError('Pilih rating dulu.');
    setBusy(true);
    setError(null);
    try {
      await api.customer.review({ bookingId, rating, comment: comment.trim() || null });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim ulasan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.reviewForm} onSubmit={submit} noValidate>
      <h2>Bagaimana tinggal di sini?</h2>
      <fieldset className={styles.stars}>
        <legend className="visually-hidden">Rating</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className={n <= rating ? styles.starOn : undefined}>
            <input type="radio" name="rating" value={n} checked={rating === n} onChange={() => setRating(n)} />
            <span aria-hidden="true">★</span>
            <span className="visually-hidden">{n} dari 5, {LABELS[n]}</span>
          </label>
        ))}
        <span className={styles.starLabel} aria-live="polite">{LABELS[rating]}</span>
      </fieldset>
      <div className={f.field}>
        <label className={f.label} htmlFor={id}>Ceritakan pengalamanmu <span className={f.optional}>(opsional)</span></label>
        <textarea id={id} className={f.input} rows={4} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)}
          style={{ resize: 'vertical', font: 'inherit' }} />
        <span className={f.hint}>Ulasan tidak bisa diubah setelah dikirim. Jangan cantumkan nomor HP atau data pribadi.</span>
      </div>
      {error && <p className={f.alert} role="alert">{error}</p>}
      <div><button type="submit" className={f.button} disabled={busy}>{busy ? 'Mengirim…' : 'Kirim ulasan'}</button></div>
    </form>
  );
}
