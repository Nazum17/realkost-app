import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import s from './FilterPill.module.css';

interface Props {
  label: string;
  /** Ringkasan nilai aktif (mis. "Rp1jt–Rp1,5jt"); kosong = filter belum dipakai. */
  value?: string;
  children: (close: () => void) => ReactNode;
  align?: 'start' | 'end';
}

/** Tombol pil filter dengan panel pilihan. Tutup dengan Esc, klik di luar, atau tombol "Terapkan". */
export function FilterPill({ label, value, children, align = 'start' }: Props) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrap} className={s.wrap}>
      <button
        ref={btn}
        type="button"
        className={`${s.pill} ${value ? s.on : ''}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{value || label}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </button>
      {open && (
        <div id={id} role="group" aria-label={label} className={`${s.panel} ${align === 'end' ? s.end : ''}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
