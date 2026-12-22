import { useSyncExternalStore } from 'react';
import { serverWaking } from '../lib/http';
import styles from './ServerWakeBanner.module.css';

/** Muncul hanya bila ada request yang lambat (server demo sedang dinyalakan dari kondisi tidur). */
export function ServerWakeBanner() {
  const waking = useSyncExternalStore(serverWaking.subscribe, serverWaking.get);
  if (!waking) return null;
  return (
    <div className={styles.banner} role="status" aria-live="polite">
      <span className={styles.dot} aria-hidden="true" />
      Server sedang dinyalakan. Permintaan pertama setelah sepi bisa butuh hingga satu menit.
    </div>
  );
}
