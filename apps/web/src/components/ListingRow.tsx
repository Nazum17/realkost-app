import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ListingSummary } from '../lib/api';
import { formatRating, formatRupiah } from '../lib/format';
import { formatDistance } from '../lib/geo';
import { Photo } from './Photo';
import styles from './ListingRow.module.css';

interface Props {
  listing: ListingSummary;
  distanceKm?: number | null;
  actions?: ReactNode;
  active?: boolean;
  onHover?: (id: string | null) => void;
}

/** Kartu hasil pencarian versi baris: foto di kiri, info di kanan (pola daftar + peta). */
export function ListingRow({ listing: l, distanceKm, actions, active = false, onHover }: Props) {
  const rating = formatRating(l.rating);
  const full = l.availableRooms === 0;
  return (
    <article
      className={`${styles.row} ${active ? styles.active : ''}`}
      onMouseEnter={() => onHover?.(l.id)}
      onMouseLeave={() => onHover?.(null)}
    >
      <Link to={`/kos/${l.id}`} className={styles.link} onFocus={() => onHover?.(l.id)} onBlur={() => onHover?.(null)}>
        <Photo src={l.coverPhotoUrl} seed={l.id} sample={l.isSample} alt={`Foto ${l.name}`} width={480} className={styles.photo} />
        <div className={styles.body}>
          <p className={styles.kicker}>
            {l.type && <span className={`${styles.type} ${styles[`t${l.type}`]}`}>Kos {l.type.toLowerCase()}</span>}
            <span>{[l.district, l.city].filter(Boolean).join(', ')}</span>
          </p>
          <h3 className={styles.name}>{l.name}</h3>
          {(l.highlights?.length ?? 0) > 0 && <p className={styles.highlights}>{l.highlights!.join(' · ')}</p>}
          {distanceKm != null && <p className={styles.distance}>{formatDistance(distanceKm)} dari kamu</p>}
          <div className={styles.foot}>
            <p className={styles.price}>
              <span className={styles.from}>mulai</span>
              <b className="num">{formatRupiah(l.minPrice)}</b>
              <span className={styles.per}>/bulan</span>
            </p>
            <p className={styles.meta}>
              <span className={full ? styles.full : styles.available}>{full ? 'Penuh' : `${l.availableRooms} kamar kosong`}</span>
              <span className={styles.rating}>
                {rating ? (
                  <>
                    <span aria-hidden="true">★</span> {rating} <span className={styles.count}>({l.reviewCount})</span>
                  </>
                ) : (
                  'Belum ada ulasan'
                )}
              </span>
            </p>
          </div>
        </div>
      </Link>
      {actions && <div className={styles.actions}>{actions}</div>}
    </article>
  );
}

export function ListingRowSkeleton() {
  return (
    <div className={styles.row} aria-hidden="true">
      <div className={styles.link}>
        <div className={`${styles.photo} ${styles.shimmer}`} />
        <div className={styles.body}>
          <div className={`${styles.line} ${styles.shimmer}`} style={{ width: '40%' }} />
          <div className={`${styles.line} ${styles.shimmer}`} style={{ width: '70%', height: 20 }} />
          <div className={`${styles.line} ${styles.shimmer}`} style={{ width: '55%' }} />
        </div>
      </div>
    </div>
  );
}
