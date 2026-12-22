import { Link } from 'react-router-dom';
import { SAMPLE_PHOTOS } from '../lib/sample-photos';
import { Logo } from './Logo';
import styles from './SiteFooter.module.css';

export function SiteFooter() {
  return (
    <footer className={`tegel-band ${styles.footer}`}>
      <div className={`container ${styles.inner}`}>
        <div className={styles.brand}>
          <Logo tone="light" />
          <p>Cari kos, ajukan sewa, bayar tagihan bulanan, dan ngobrol dengan pemilik — di satu tempat.</p>
        </div>
        <nav aria-label="Untuk penyewa" className={styles.links}>
          <h2>Penyewa</h2>
          <Link to="/cari">Cari kos</Link>
          <Link to="/bandingkan">Bandingkan kos</Link>
          <a href="/#cara-memesan">Cara memesan</a>
        </nav>
        <nav aria-label="Untuk pemilik" className={styles.links}>
          <h2>Pemilik kos</h2>
          <Link to="/pemilik">Daftarkan kos</Link>
          <Link to="/masuk">Masuk ke dasbor</Link>
        </nav>
        <p className={styles.note}>
          {SAMPLE_PHOTOS
            ? 'Sebagian kos memakai nama, lokasi, dan foto asli dari Google Maps (sumbernya tercantum di halaman kos); akun pemilik dan sebagian rincian adalah data demo. Foto bertanda “Foto contoh” adalah foto berlisensi dari tempat lain, bukan foto kos tersebut. '
            : 'RealKost versi demo untuk tugas kuliah: listing dan transaksi dibuat oleh pengguna uji. '}
          Pembayaran di versi ini adalah simulasi — tidak ada uang sungguhan yang berpindah.
        </p>
      </div>
    </footer>
  );
}
