import { useEffect, useState } from 'react';
import { useCompare } from '../lib/compare';
import s from '../features/compare/Compare.module.css';

/** Tombol "+ Bandingkan" di kartu kos dan halaman detail. */
export function CompareToggle({ id, name }: { id: string; name: string }) {
  const compare = useCompare();
  const [full, setFull] = useState(false);
  const on = compare.has(id);

  useEffect(() => {
    if (!full) return;
    const t = setTimeout(() => setFull(false), 4000);
    return () => clearTimeout(t);
  }, [full]);

  function toggle() {
    if (on) compare.remove(id);
    else if (!compare.add(id)) setFull(true);
  }

  return (
    <span className={s.toggleWrap}>
      <button type="button" aria-pressed={on} className={`${s.toggle} ${on ? s.toggleOn : ''}`} onClick={toggle}>
        {on ? '✓ Dibandingkan' : '+ Bandingkan'}
        <span className="visually-hidden"> {name}</span>
      </button>
      <span role="status" className={s.toggleFull}>
        {full ? 'Maksimal 3 kos. Hapus salah satu dulu.' : ''}
      </span>
    </span>
  );
}
