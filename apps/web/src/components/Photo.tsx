import { useState } from 'react';
import { SAMPLE_PHOTOS, samplePhoto } from '../lib/sample-photos';
import styles from './Photo.module.css';

interface PhotoProps {
  src: string | null;
  /** Dipakai untuk memilih foto contoh yang konsisten bila src kosong. */
  seed: string;
  alt: string;
  width?: number;
  className?: string;
  eager?: boolean;
  /** Foto milik kos contoh: selalu diberi label "Foto contoh". */
  sample?: boolean;
}

/**
 * Foto contoh (Unsplash, berlabel "Foto contoh") hanya untuk data dummy saat development.
 * Build produksi tidak memuat foto pihak ketiga: kos tanpa foto yang bisa dimuat menampilkan
 * penanda "Foto belum tersedia". Aktifkan lagi di build dengan VITE_SAMPLE_PHOTOS=on bila perlu.
 */
export function Photo({ src, seed, alt, width = 800, className, eager = false, sample = false }: PhotoProps) {
  const [failed, setFailed] = useState(false);
  const missing = !src || failed;

  if (missing && !SAMPLE_PHOTOS) {
    return (
      <div className={`${styles.frame} ${styles.empty} ${className ?? ''}`} role="img" aria-label={`${alt} (foto belum tersedia)`}>
        <span>Foto belum tersedia</span>
      </div>
    );
  }

  const url = missing ? samplePhoto(seed, width) : src;
  return (
    <div className={`${styles.frame} ${className ?? ''}`}>
      <img
        src={url}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        onError={() => !missing && setFailed(true)}
        className={styles.img}
      />
      {(missing || sample) && <span className={styles.badge}>Foto contoh</span>}
    </div>
  );
}
