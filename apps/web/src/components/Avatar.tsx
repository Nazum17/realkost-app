import { useState } from 'react';
import styles from './Avatar.module.css';

interface AvatarProps {
  name: string;
  url?: string | null;
  /** Kelas bingkai (ukuran, warna, sudut) dari komponen pemakai. */
  className?: string;
}

/** Foto profil bila ada; kalau kosong atau gagal dimuat, kembali ke avatar bawaan berupa inisial. */
export function Avatar({ name, url, className }: AvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  const showPhoto = !!url && failedUrl !== url;
  return (
    <span className={`${className ?? ''} ${showPhoto ? styles.withPhoto : ''}`} aria-hidden="true">
      {showPhoto ? (
        <img
          src={url}
          alt=""
          decoding="async"
          onError={() => setFailedUrl(url)}
          className={styles.img}
        />
      ) : (
        initial
      )}
    </span>
  );
}
