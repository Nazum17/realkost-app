import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ListingSummary } from '../lib/api';
import { formatRating, formatRupiah } from '../lib/format';
import { formatDistance } from '../lib/geo';
import { Photo } from './Photo';
import styles from './ListingCard.module.css';

/** distanceKm: jarak dari penyewa (hanya bila ia mengizinkan lokasi). actions: tombol di luar tautan kartu. */
export function ListingCard({ listing, distanceKm, actions }: { listing: ListingSummary; distanceKm?: number | null; actions?: ReactNode }) {
  const rating = formatRating(listing.rating);
  return (
    <article className={styles.card}>
      <Link to={`/kos/${listing.id}`} className={styles.link}>
        <Photo src={listing.coverPhotoUrl} seed={listing.id} sample={listing.isSample} alt={`Foto ${listing.name}`} width={720} className={styles.photo} />
        <div className={styles.body}>
          <div className={styles.top}>
            <h3 className={styles.name}>{listing.name}</h3>
            {listing.type && <span className={styles.type}>{listing.type}</span>}
          </div>
          <p className={styles.where}>
            {listing.district}, {listing.city}
          </p>
          {distanceKm != null && <p className={styles.distance}>{formatDistance(distanceKm)} dari kamu</p>}
          <p className={styles.price}>
            <span className="num">{formatRupiah(listing.minPrice)}</span>
            <span className={styles.per}> /bulan</span>
          </p>
          <div className={styles.meta}>
            <span className={listing.availableRooms > 0 ? styles.available : styles.full}>
              {listing.availableRooms > 0 ? `${listing.availableRooms} kamar kosong` : 'Penuh'}
            </span>
            <span className={styles.rating}>
              {rating ? (
                <>
                  <span aria-hidden="true">★</span> {rating}
                  <span className={styles.count}> ({listing.reviewCount})</span>
                </>
              ) : (
                'Belum ada ulasan'
              )}
            </span>
          </div>
        </div>
      </Link>
      {actions && <div className={styles.actions}>{actions}</div>}
    </article>
  );
}

export function ListingCardSkeleton() {
  return (
    <div className={styles.card} aria-hidden="true">
      <div className={`${styles.photo} ${styles.shimmer}`} />
      <div className={styles.body}>
        <div className={`${styles.line} ${styles.shimmer}`} style={{ width: '70%' }} />
        <div className={`${styles.line} ${styles.shimmer}`} style={{ width: '45%' }} />
        <div className={`${styles.line} ${styles.shimmer}`} style={{ width: '55%', height: 20 }} />
      </div>
    </div>
  );
}
