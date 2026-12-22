import { Link } from 'react-router-dom';
import { useAuth } from '../auth/auth';
import styles from './OwnerLandingPage.module.css';

/**
 * Halaman "Untuk pemilik kos". Semua aturan di sini mengikuti perilaku sistem yang sebenarnya:
 * syarat kirim verifikasi (property.service SUBMIT_RULES), batas 48 jam menjawab pengajuan dan
 * 24 jam pembayaran (trigger & penjadwal booking, migrasi 0006).
 */

// Ilustrasi papan kunci: bukan data kos sungguhan (aria-hidden, diberi keterangan "Ilustrasi").
const KEYS: { room: string; state: 'free' | 'taken' | 'wait' | 'fix' }[] = [
  { room: '1', state: 'taken' },
  { room: '2', state: 'free' },
  { room: '3', state: 'taken' },
  { room: '4', state: 'wait' },
  { room: '5', state: 'free' },
  { room: '6', state: 'fix' },
];
const KEY_LABEL = { free: 'Tersedia', taken: 'Ditempati', wait: 'Dipesan', fix: 'Perbaikan' } as const;

export function OwnerLandingPage() {
  const { account } = useAuth();
  const isOwner = account?.type === 'owner';
  const signedInOther = account && !isOwner;

  const primary = isOwner
    ? { to: '/akun/kos/baru', label: 'Tambah kos baru' }
    : { to: '/daftar?sebagai=pemilik', label: 'Daftar sebagai pemilik' };

  return (
    <>
      <section className={styles.hero} aria-labelledby="owner-title">
        <div className={`container ${styles.heroInner}`}>
          <div className={styles.copy}>
            <h1 id="owner-title" className={styles.title}>
              Satu papan untuk semua kamar kosmu.
            </h1>
            <p className={styles.lede}>
              Catat kamar dan harganya, terima pengajuan sewa, pantau tagihan bulanan penyewa, dan balas chat dari satu dasbor. Penyewa hanya bisa memesan
              kamar yang kamu tandai kosong.
            </p>
            <div className={styles.actions}>
              <Link to={primary.to} className={styles.cta}>
                {primary.label}
              </Link>
              {isOwner ? (
                <Link to="/akun" className={styles.secondary}>
                  Buka dashboard pemilik
                </Link>
              ) : (
                !account && (
                  <Link to="/masuk?next=/akun" className={styles.secondary}>
                    Sudah punya akun? Masuk
                  </Link>
                )
              )}
            </div>
            {signedInOther && (
              <p className={styles.note} role="note">
                Kamu sedang masuk sebagai {account.type === 'admin' ? 'admin' : 'penyewa'}. Akun pemilik memakai email terpisah:
                keluar dulu, lalu daftar sebagai pemilik.
              </p>
            )}
          </div>

          <figure className={styles.board} aria-hidden="true">
            <div className={styles.hooks}>
              {KEYS.map((k, i) => (
                <div key={k.room} className={styles.key} data-state={k.state} style={{ '--i': i } as React.CSSProperties}>
                  <span className={styles.ring} />
                  <span className={styles.tag}>
                    <span className={`num ${styles.room}`}>{k.room}</span>
                    <span className={styles.lamp} />
                    <span className={styles.keyLabel}>{KEY_LABEL[k.state]}</span>
                  </span>
                </div>
              ))}
            </div>
            <figcaption className={styles.caption}>Ilustrasi papan kamar di dashboard pemilik</figcaption>
          </figure>
        </div>
      </section>

      <section className={`container ${styles.section}`} aria-labelledby="tayang-title">
        <div className={styles.sectionHead}>
          <h2 id="tayang-title" className={styles.h2}>
            Dari draf sampai tayang
          </h2>
          <p className={styles.sectionLede}>
            Setiap kos baru diperiksa moderator sebelum muncul di pencarian, supaya penyewa hanya melihat listing yang datanya
            lengkap.
          </p>
        </div>
        <ol className={styles.flow}>
          <li>
            <h3>Simpan sebagai draf</h3>
            <p>Isi nama, alamat, kota, kecamatan, dan tipe kos. Draf belum terlihat oleh siapa pun selain kamu.</p>
          </li>
          <li>
            <h3>Lengkapi syaratnya</h3>
            <p>Minimal satu kamar dengan harga per bulan, tiga foto, dan deskripsi 30 karakter. Dashboard menunjukkan yang masih kurang.</p>
          </li>
          <li>
            <h3>Kirim untuk verifikasi</h3>
            <p>Moderator meninjau listingmu. Bila ada yang perlu diperbaiki, alasannya ditulis dan kamu bisa mengirim ulang.</p>
          </li>
          <li>
            <h3>Tayang di pencarian</h3>
            <p>Penyewa bisa melihat kamar kosong dan mengajukan sewa. Mengubah foto listing yang tayang akan mengirimnya ke verifikasi lagi.</p>
          </li>
        </ol>
      </section>

      <section className={styles.clock} aria-labelledby="pengajuan-title">
        <div className="container">
          <h2 id="pengajuan-title" className={styles.h2}>
            Saat pengajuan sewa masuk
          </h2>
          <dl className={styles.timeline}>
            <div>
              <dt>
                <span className="num">48</span> jam
              </dt>
              <dd>
                Waktumu untuk menerima atau menolak. Menolak wajib disertai alasan. Pengajuan yang tidak dijawab kedaluwarsa
                otomatis.
              </dd>
            </div>
            <div>
              <dt>
                <span className="num">24</span> jam
              </dt>
              <dd>Setelah kamu menerima, penyewa punya waktu sehari untuk membayar. Lewat dari itu, pengajuan batal sendiri.</dd>
            </div>
            <div>
              <dt>Lunas</dt>
              <dd>
                Booking terkonfirmasi dan tanggalnya terkunci: kamar yang sama tidak bisa dipesan orang lain untuk periode itu.
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className={`container ${styles.section} ${styles.prep}`} aria-labelledby="siapkan-title">
        <div>
          <h2 id="siapkan-title" className={styles.h2}>
            Yang perlu disiapkan
          </h2>
          <ul className={styles.checklist}>
            <li>Email aktif. Calon penyewa bertanya lewat chat di RealKost, jadi nomormu tidak perlu dipajang.</li>
            <li>Foto kamar, kamar mandi, dan tampak depan. Lokasi GPS dan data kamera dihapus otomatis saat diunggah.</li>
            <li>Harga sewa per bulan untuk setiap kamar dan fasilitas yang benar-benar ada.</li>
            <li>Aturan kos (jam malam, tamu, hewan peliharaan) agar penyewa tahu sebelum mengajukan.</li>
          </ul>
        </div>
        <div className={styles.prepCta}>
          <Link to={primary.to} className={styles.ctaDark}>
            {primary.label}
          </Link>
        </div>
      </section>
    </>
  );
}
