import { useCallback, useEffect, useRef, useState } from 'react';
import { Photo } from '../../components/Photo';
import type { PhotoItem } from '../../lib/api';
import { creditParts } from '../../lib/photo-credit';
import styles from './Gallery.module.css';

/**
 * Galeri: satu foto utama + sampai 4 foto kecil. Klik membuka penampil layar penuh (<dialog>)
 * dengan panah, geser (sentuh), keyboard, dan deretan thumbnail. Foto besar hanya dimuat saat dibuka.
 */
export function Gallery({ photos, seed, name, sample = false }: { photos: PhotoItem[]; seed: string; name: string; sample?: boolean }) {
  const usable = photos.filter((p) => p.url);
  const [index, setIndex] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const touchX = useRef<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  const open = (i: number) => {
    if (!usable.length) return;
    setIndex(i);
    dialog.current?.showModal();
  };
  const go = useCallback((delta: number) => setIndex((i) => (i === null ? i : (i + delta + usable.length) % usable.length)), [usable.length]);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    d.addEventListener('keydown', onKey);
    return () => d.removeEventListener('keydown', onKey);
  }, [go]);

  // Thumbnail aktif selalu terlihat di deretan bawah.
  useEffect(() => {
    if (index === null) return;
    strip.current?.querySelector<HTMLElement>(`[data-i="${index}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [index]);

  // Foto asli tidak pernah ditambal foto contoh: jumlah slot mengikuti foto yang ada.
  // Tanpa foto sama sekali: satu bidang "Foto belum tersedia" (atau foto contoh berlabel saat development).
  const shown = usable.length === 0 ? 1 : Math.min(usable.length, 5) === 4 ? 3 : Math.min(usable.length, 5);
  const current = index === null ? null : usable[index];

  return (
    <>
      <div className={styles.wrap}>
      <div className={styles.gallery} data-count={shown}>
        {Array.from({ length: shown }, (_, i) => {
          const p = usable[i];
          const img = (
            <Photo
              src={i === 0 ? (p?.url ?? null) : (p?.thumbUrl ?? p?.url ?? null)}
              seed={seed}
              alt={p ? `Foto ${i + 1} ${name}` : `Foto ${name}`}
              width={i === 0 ? 1200 : 600}
              eager={i === 0}
              sample={sample && i === 0}
              className={styles.img}
            />
          );
          return p ? (
            <button key={i} type="button" data-slot={i} className={styles.cell} onClick={() => open(i)} aria-label={`Buka foto ${i + 1} dari ${usable.length}`}>
              {img}
              {i === shown - 1 && usable.length > shown && <span className={styles.more}>+{usable.length - shown} foto</span>}
            </button>
          ) : (
            <div key={i} data-slot={i} className={styles.cell}>{img}</div>
          );
        })}
      </div>
        {sample && usable.length > 0 && (
          <p className={styles.sampleNote}>
            Kos contoh untuk demo. Foto menggambarkan suasana kos pada umumnya, bukan foto kos ini. Sumber dan lisensi tiap foto ada di penampil foto.
          </p>
        )}
        {usable.length > 1 && (
          <button type="button" className={styles.allPhotos} onClick={() => open(0)}>
            <GridIcon /> Lihat semua {usable.length} foto
          </button>
        )}
      </div>

      <dialog
        ref={dialog}
        className={styles.viewer}
        aria-label={`Foto ${name}`}
        onClose={() => setIndex(null)}
        onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
      >
        {current && (
          <div className={styles.stage}>
            <header className={styles.bar}>
              <span className="num">{index! + 1} / {usable.length}</span>
              <span className={styles.barName}>{name}</span>
              <button type="button" className={styles.close} onClick={() => dialog.current?.close()} aria-label="Tutup galeri">✕</button>
            </header>
            <figure
              className={styles.figure}
              onTouchStart={(e) => (touchX.current = e.touches[0]?.clientX ?? null)}
              onTouchEnd={(e) => {
                const start = touchX.current;
                const endX = e.changedTouches[0]?.clientX;
                touchX.current = null;
                if (start == null || endX == null || Math.abs(endX - start) < 40) return;
                go(endX < start ? 1 : -1);
              }}
            >
              <img key={current.url} src={current.url!} alt={`Foto ${index! + 1} ${name}`} width={current.width ?? undefined} height={current.height ?? undefined} decoding="async" />
              {(sample || current.credit) && (
                <figcaption className={styles.credit}>
                  {sample && <b>Foto contoh</b>}
                  {current.credit && <CreditLine credit={current.credit} url={current.creditUrl ?? null} />}
                </figcaption>
              )}
            </figure>
            {usable.length > 1 && (
              <>
                <button type="button" className={`${styles.arrow} ${styles.prev}`} onClick={() => go(-1)} aria-label="Foto sebelumnya">‹</button>
                <button type="button" className={`${styles.arrow} ${styles.next}`} onClick={() => go(1)} aria-label="Foto berikutnya">›</button>
                <div className={styles.strip} ref={strip}>
                  {usable.map((p, i) => (
                    <button key={p.url} type="button" data-i={i} className={styles.stripItem} aria-current={i === index} onClick={() => setIndex(i)} aria-label={`Foto ${i + 1}`}>
                      <img src={p.thumbUrl ?? p.url!} alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}

function GridIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M1 1h5v5H1zM8 1h5v5H8zM1 8h5v5H1zM8 8h5v5H8z" fill="currentColor" />
    </svg>
  );
}

/** Kredit foto: pembuat/sumber menaut ke halaman sumber, lisensi menaut ke teks lisensinya. */
function CreditLine({ credit, url }: { credit: string; url: string | null }) {
  const { by, license, licenseUrl } = creditParts(credit);
  const ext = { target: '_blank', rel: 'noopener noreferrer' } as const;
  return (
    <span>
      {url ? <a href={url} {...ext}>{by}</a> : by}
      {license && licenseUrl && <>, <a href={licenseUrl} {...ext}>{license}</a></>}
    </span>
  );
}
