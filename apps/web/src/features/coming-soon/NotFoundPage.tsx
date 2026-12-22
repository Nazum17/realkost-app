import { Link } from 'react-router-dom';
import styles from './ComingSoonPage.module.css';

export function NotFoundPage() {
  return (
    <section className={`container ${styles.page}`}>
      <h1 className={styles.title}>Halaman tidak ditemukan</h1>
      <p className={styles.body}>Alamatnya mungkin salah ketik, atau kos ini sudah tidak tayang.</p>
      <Link to="/cari" className={styles.cta}>
        Cari kos lain
      </Link>
    </section>
  );
}
