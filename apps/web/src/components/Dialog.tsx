import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import f from './form.module.css';
import styles from './Dialog.module.css';

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

/**
 * Dialog modal berbasis <dialog> bawaan browser: fokus terkunci, Esc menutup.
 * Dirender lewat portal ke <body> agar tidak mewarisi gaya induk (mis. sel tabel rata kanan/nowrap).
 */
export function Dialog({ open, title, onClose, children, wide }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return createPortal(
    <dialog
      ref={ref}
      className={`${styles.dialog} ${wide ? styles.wide : ''}`}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className={styles.body}>
        <h2 id={titleId} className={styles.title}>{title}</h2>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}

interface ReasonDialogProps {
  open: boolean;
  title: string;
  description?: string;
  label: string;
  confirmLabel: string;
  minLength?: number;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<unknown>;
}

/** Dialog untuk aksi yang wajib disertai alasan (tolak, tangguhkan, sembunyikan). */
export function ReasonDialog({ open, title, description, label, confirmLabel, minLength = 10, danger, onClose, onConfirm }: ReasonDialogProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
    }
  }, [open]);
  const tooShort = reason.trim().length < minLength;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (tooShort) return setError(`Tuliskan minimal ${minLength} karakter supaya jelas.`);
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title={title} onClose={onClose}>
      <form className={f.form} onSubmit={submit} noValidate>
        {description && <p className={styles.description}>{description}</p>}
        <div className={f.field}>
          <label className={f.label} htmlFor={id}>{label}</label>
          <textarea
            id={id}
            className={`${f.input} ${styles.textarea}`}
            rows={4}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-hint`}
          />
          <span id={`${id}-hint`} className={error ? f.error : f.hint}>
            {error ?? `${reason.trim().length} / minimal ${minLength} karakter`}
          </span>
        </div>
        <div className={styles.actions}>
          <button type="button" className={f.buttonGhost} onClick={onClose} disabled={busy}>Batal</button>
          <button type="submit" className={danger ? f.buttonDanger : f.button} disabled={busy}>
            {busy ? 'Menyimpan…' : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
