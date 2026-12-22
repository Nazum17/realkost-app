import type { ListingSummary } from '../lib/api';
import { formatRupiah } from '../lib/format';
import { SAMPLE_PHOTOS, samplePhoto } from '../lib/sample-photos';
import { LogoMark } from './Logo';
import styles from './PhoneDemo.module.css';

/**
 * HP berisi tampilan RealKost yang sesungguhnya: daftar kos asli dari API, bergulir pelan.
 * Animasi murni CSS (transform), berhenti saat disorot dan saat pengguna memilih kurangi gerakan.
 */
export function PhoneDemo({ listings }: { listings: ListingSummary[] }) {
  const items = listings.slice(0, 5);
  const loop = [...items, ...items];

  return (
    <div className={styles.phone} role="img" aria-label="Contoh tampilan aplikasi RealKost di ponsel: daftar kos dengan kamar kosong">
      <div className={styles.notch} aria-hidden="true" />
      <div className={styles.screen} aria-hidden="true">
        <div className={styles.appbar}>
          <LogoMark size={16} />
          <span>Kos di Malang</span>
        </div>
        <div className={styles.viewport}>
          <ul className={styles.feed} style={{ ['--n' as string]: items.length }}>
            {loop.map((l, i) => (
              <li key={`${l.id}-${i}`} className={styles.item}>
                {l.coverPhotoUrl || SAMPLE_PHOTOS ? <img src={l.coverPhotoUrl ?? samplePhoto(l.id, 240)} alt="" loading="lazy" /> : <span className={styles.noPhoto} aria-hidden="true" />}
                <div>
                  <b>{l.name}</b>
                  <span>
                    {l.district}, {l.type}
                  </span>
                  <em className="num">{formatRupiah(l.minPrice)}</em>
                </div>
                {l.availableRooms > 0 && <i className={styles.dot} />}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
