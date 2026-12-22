import { useRef, useState } from 'react';
import f from '../../../components/form.module.css';
import { api, type OwnerListing } from '../../../lib/api';
import { usePublicConfig } from '../../../lib/config';
import styles from '../Owner.module.css';

const ACCEPT = 'image/jpeg,image/png,image/webp,image/avif';
const MAX_PHOTOS = 20;

interface Props {
  listing: OwnerListing;
  disabled?: boolean;
  onChange: (next: OwnerListing, message?: string) => void;
}

export function PhotoManager({ listing, disabled, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Batas per unggahan mengikuti server (UPLOAD_MAX_FILES / UPLOAD_MAX_MB); server tetap memeriksa sendiri.
  const { uploads } = usePublicConfig().config;
  const maxBytes = uploads.maxMb * 1024 * 1024;
  const photos = listing.photos;
  const left = MAX_PHOTOS - photos.length;

  async function run(label: string, fn: () => Promise<{ listing: OwnerListing }>, message?: string) {
    setBusy(label);
    setError(null);
    try {
      onChange((await fn()).listing, message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan foto.');
    } finally {
      setBusy(null);
    }
  }

  function pick(files: FileList | null) {
    if (!files?.length) return;
    const list = [...files];
    const tooBig = list.filter((x) => x.size > maxBytes);
    if (tooBig.length) return setError(`${tooBig.map((x) => x.name).join(', ')} lebih dari ${uploads.maxMb} MB. Kecilkan dulu lalu unggah lagi.`);
    const perBatch = Math.min(uploads.maxFiles, left);
    if (list.length > perBatch) return setError(`Pilih paling banyak ${perBatch} foto sekaligus.`);
    const warn = listing.status === 'approved' ? ' Listing kembali menunggu verifikasi.' : '';
    void uploadOneByOne(list, warn);
    if (input.current) input.current.value = '';
  }

  /**
   * Satu foto per request: batas body request hosting serverless (±4,5 MB) tidak terlampaui berapa pun jumlah foto
   * yang dipilih. Bila satu foto gagal, foto yang sudah masuk tetap ditampilkan dan pengguna diberi tahu jumlahnya.
   */
  async function uploadOneByOne(list: File[], warn: string) {
    setBusy('upload');
    setError(null);
    let latest: OwnerListing | null = null;
    let done = 0;
    try {
      for (const file of list) {
        latest = (await api.owner.uploadPhotos(listing.id, [file])).listing;
        done++;
      }
      if (latest) onChange(latest, `${done} foto diunggah.${warn}`);
    } catch (err) {
      if (latest) onChange(latest, `${done} dari ${list.length} foto diunggah.`);
      const reason = err instanceof Error ? err.message : 'Gagal menyimpan foto.';
      setError(done > 0 ? `${done} dari ${list.length} foto sudah diunggah. Foto berikutnya gagal: ${reason}` : reason);
    } finally {
      setBusy(null);
    }
  }

  function move(index: number, delta: number) {
    const ids = photos.map((p) => p.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    void run(`move-${moved}`, () => api.owner.reorderPhotos(listing.id, ids));
  }

  return (
    <div className={styles.photoManager}>
      <p className={styles.sectionHint}>
        Foto pertama menjadi sampul di hasil pencarian. Minimal 3 foto yang jelas: kamar, kamar mandi, dan tampak depan.
        Lokasi GPS dan data kamera di foto dihapus otomatis.
      </p>

      {photos.length > 0 && (
        <ol className={styles.photoGrid} aria-label="Urutan foto">
          {photos.map((p, i) => (
            <li key={p.id} className={styles.photoItem} aria-busy={busy === `move-${p.id}`}>
              {p.thumbUrl && !p.broken ? (
                <img src={p.thumbUrl} alt={`Foto ${i + 1}`} loading="lazy" decoding="async" width={240} height={180} />
              ) : (
                <span className={styles.photoBroken}>Foto lama tidak bisa dimuat. Ganti dengan foto baru.</span>
              )}
              {i === 0 && <span className={styles.coverTag}>Sampul</span>}
              {!disabled && (
                <div className={styles.photoActions}>
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0 || !!busy} aria-label={`Geser foto ${i + 1} ke depan`}>Ke depan</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === photos.length - 1 || !!busy} aria-label={`Geser foto ${i + 1} ke belakang`}>Ke belakang</button>
                  <button
                    type="button"
                    className={styles.photoDelete}
                    disabled={!!busy}
                    onClick={() => window.confirm('Hapus foto ini? File dihapus permanen.') && void run(`del-${p.id}`, () => api.owner.deletePhoto(listing.id, p.id), 'Foto dihapus.')}
                  >
                    Hapus
                  </button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {!disabled && left > 0 && (
        <label className={styles.dropzone} aria-busy={busy === 'upload'}>
          <input ref={input} type="file" accept={ACCEPT} multiple onChange={(e) => pick(e.target.files)} disabled={!!busy} />
          <b>{busy === 'upload' ? 'Mengunggah dan mengoptimalkan foto…' : photos.length ? 'Tambah foto' : 'Unggah foto kos'}</b>
          <span>JPG, PNG, WebP, atau AVIF, maks. {uploads.maxMb} MB per foto dan {uploads.maxFiles} foto sekali unggah. Sisa kuota {left} foto.</span>
        </label>
      )}
      {error && <p className={f.alert} role="alert">{error}</p>}
    </div>
  );
}
