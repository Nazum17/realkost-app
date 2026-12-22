import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import styles from './AuthShell.module.css';

const WINDOWS = 24;

/**
 * Kerangka halaman masuk/daftar. Panel kanan adalah fasad kos di malam hari: setiap jendela
 * yang menyala mewakili satu kamar kosong dari database (dibatasi 24 jendela).
 */
export function AuthShell({ title, intro, children, tone = 'public' }: { title: string; intro?: ReactNode; children: ReactNode; tone?: 'public' | 'admin' }) {
  return (
    <div className={styles.shell}>
      <section className={styles.formSide}>
        <div className={styles.formInner}>
          <h1 className={styles.title}>{title}</h1>
          {intro && <div className={styles.intro}>{intro}</div>}
          {children}
        </div>
      </section>
      {tone === 'public' ? <Facade /> : <AdminPanel />}
    </div>
  );
}

function Facade() {
  const stats = useQuery({ queryKey: ['meta', 'stats'], queryFn: api.stats });
  const available = stats.data?.availableRooms ?? 0;
  const lit = Math.min(WINDOWS, available);
  return (
    <aside className={styles.facade} aria-label="Kamar kosong saat ini">
      <div className={styles.building} aria-hidden="true">
        {Array.from({ length: WINDOWS }, (_, i) => (
          <span key={i} className={i < lit ? styles.windowLit : styles.window} style={{ animationDelay: `${(i % 7) * 90}ms` }} />
        ))}
        <span className={styles.door} />
      </div>
      {stats.data && (
        <p className={styles.caption}>
          <b className="num">{available}</b> kamar sedang kosong di <b className="num">{stats.data.houses}</b> kos,{' '}
          <span className="num">{stats.data.cities}</span> kota.
          {available > 0 && <> Satu jendela menyala untuk satu kamar{available > WINDOWS ? ` (${WINDOWS} pertama)` : ''}.</>}
        </p>
      )}
    </aside>
  );
}

function AdminPanel() {
  return (
    <aside className={`${styles.facade} ${styles.adminPanel}`}>
      <p className={styles.caption}>
        Area ini khusus tim RealKost. Sesi admin berakhir setelah 30 menit tanpa aktivitas, dan setiap tindakan dicatat.
      </p>
    </aside>
  );
}
