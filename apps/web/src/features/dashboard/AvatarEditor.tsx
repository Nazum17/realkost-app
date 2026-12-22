/** Foto profil penyewa: lihat, unggah, ganti, atau hapus (kembali ke inisial). Server tetap memeriksa ulang semuanya. */
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { Avatar } from '../../components/Avatar';
import f from '../../components/form.module.css';
import { api, ApiError, type Account } from '../../lib/api';
import styles from './AvatarEditor.module.css';

const ACCEPT = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
const MAX_MB = 2;

export function AvatarEditor({ account, onChange }: { account: Account; onChange: (a: Account) => void }) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function reset() {
    setFile(null);
    setPreview(null);
    if (inputRef.current) inputRef.current.value = '';
  }

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    setMessage(null);
    setConfirmRemove(false);
    if (!chosen) return;
    if (!ACCEPT.includes(chosen.type)) {
      reset();
      return setMessage({ tone: 'error', text: 'Format foto tidak didukung. Gunakan JPG, PNG, WebP, atau AVIF.' });
    }
    if (chosen.size > MAX_MB * 1024 * 1024) {
      reset();
      return setMessage({ tone: 'error', text: `Ukuran foto maksimal ${MAX_MB} MB. Kecilkan dulu lalu pilih lagi.` });
    }
    setFile(chosen);
    setPreview(URL.createObjectURL(chosen));
  }

  async function save() {
    if (!file) return;
    setBusy('upload');
    setMessage(null);
    try {
      const res = await api.account.uploadAvatar(file);
      onChange(res.account);
      reset();
      setMessage({ tone: 'ok', text: 'Foto profil tersimpan.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Foto gagal diunggah. Coba lagi.' });
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy('remove');
    setMessage(null);
    try {
      const res = await api.account.removeAvatar();
      onChange(res.account);
      setConfirmRemove(false);
      setMessage({ tone: 'ok', text: 'Foto profil dihapus. Sekarang memakai inisial namamu.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Foto gagal dihapus. Coba lagi.' });
    } finally {
      setBusy(null);
    }
  }

  const hasPhoto = !!account.avatarUrl;
  return (
    <section className={styles.editor} aria-labelledby={`${inputId}-title`}>
      <Avatar name={account.name} url={preview ?? account.avatarUrl} className={styles.big} />
      <div className={styles.body}>
        <h2 id={`${inputId}-title`} className={styles.title}>Foto profil</h2>
        <p className={styles.hint}>
          {preview ? 'Pratinjau foto baru. Simpan untuk memakainya.' : hasPhoto ? 'Foto ini tampil di dasbor dan menu akunmu.' : 'Belum ada foto, jadi yang tampil inisial namamu.'}
          {' '}JPG, PNG, WebP, atau AVIF, maks. {MAX_MB} MB. Foto dipotong persegi.
        </p>
        {message && (
          <div className={message.tone === 'ok' ? f.success : f.alert} role={message.tone === 'ok' ? 'status' : 'alert'}>{message.text}</div>
        )}
        <div className={styles.actions}>
          <input ref={inputRef} id={inputId} type="file" accept={ACCEPT.join(',')} className={styles.file} onChange={pick} disabled={!!busy} />
          {file ? (
            <>
              <button type="button" className={`${f.button} ${f.small}`} onClick={save} disabled={!!busy}>
                {busy === 'upload' ? 'Mengunggah…' : 'Simpan foto'}
              </button>
              <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={reset} disabled={!!busy}>Batal</button>
            </>
          ) : (
            <label htmlFor={inputId} className={`${f.buttonGhost} ${f.small} ${styles.pick}`} aria-disabled={!!busy}>
              {hasPhoto ? 'Ganti foto' : 'Unggah foto'}
            </label>
          )}
          {hasPhoto && !file && (
            confirmRemove ? (
              <>
                <button type="button" className={`${f.buttonDanger} ${f.small}`} onClick={remove} disabled={!!busy}>
                  {busy === 'remove' ? 'Menghapus…' : 'Ya, hapus foto'}
                </button>
                <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={() => setConfirmRemove(false)} disabled={!!busy}>Batal</button>
              </>
            ) : (
              <button type="button" className={`${f.buttonDanger} ${f.small}`} onClick={() => { setConfirmRemove(true); setMessage(null); }}>
                Hapus foto
              </button>
            )
          )}
        </div>
      </div>
    </section>
  );
}
