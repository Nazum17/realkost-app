import { useMyLocation } from '../lib/useMyLocation';
import { Dialog } from './Dialog';
import f from './form.module.css';
import styles from './LocationConsent.module.css';

/**
 * Langkah 1 izin lokasi: penjelasan RealKost sebelum jendela izin browser muncul.
 * Dipasang sekali di layout; dibuka oleh useMyLocation().ask() dari halaman mana pun.
 */
export function LocationConsent() {
  const loc = useMyLocation();
  return (
    <Dialog open={loc.status === 'consent'} title="Izinkan RealKost memakai lokasimu?" onClose={loc.dismiss}>
      <p className={styles.text}>
        Lokasimu hanya dipakai di perangkat ini untuk menghitung jarak ke kos. RealKost tidak menyimpannya.
      </p>
      <div className={styles.actions}>
        <button type="button" className={f.buttonGhost} onClick={loc.dismiss}>
          Nanti saja
        </button>
        <button type="button" className={f.button} onClick={loc.confirm} autoFocus>
          Izinkan lokasi
        </button>
      </div>
    </Dialog>
  );
}

/** Pesan hasil permintaan lokasi (ditolak / gagal / sedang membaca). */
export function LocationStatusNote() {
  const loc = useMyLocation();
  if (loc.status === 'locating') return <p className={styles.note} role="status">Membaca lokasimu…</p>;
  if (loc.status === 'denied') {
    return (
      <p className={`${styles.note} ${styles.warn}`} role="alert">
        Akses lokasi ditolak. Kamu bisa mengizinkannya lewat ikon gembok di bilah alamat browser.
      </p>
    );
  }
  if (loc.status === 'error') {
    return (
      <p className={`${styles.note} ${styles.warn}`} role="alert">
        Lokasimu tidak terbaca. Coba lagi di tempat terbuka atau periksa GPS.{' '}
        <button type="button" className={styles.link} onClick={loc.confirm}>
          Coba lagi
        </button>
      </p>
    );
  }
  return null;
}
