import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type ListingSummary } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { SearchBar } from '../../components/SearchBar';
import { ListingCard, ListingCardSkeleton } from '../../components/ListingCard';
import styles from './LandingPage.module.css';

/**
 * Papan kunci: gantungan kunci kamar seperti di meja penjaga kos lama.
 * Setiap kunci = satu kos yang SEKARANG masih punya kamar kosong (data asli, bisa diklik).
 */
function KeyRack({ listings, loading }: { listings: ListingSummary[]; loading: boolean }) {
  const keys = listings.slice(0, 6);
  return (
    <figure className={styles.rack} aria-label="Kos yang masih punya kamar kosong">
      <div className={styles.board}>
        <span className={styles.boardSign}>Kamar kosong hari ini</span>
        <ul className={styles.hooks}>
          {loading
            ? Array.from({ length: 6 }, (_, i) => <li key={i} className={styles.keySkeleton} aria-hidden="true" />)
            : keys.map((l, i) => (
                <li key={l.id} style={{ ['--i' as string]: i }}>
                  <Link to={`/kos/${l.id}`} className={styles.key}>
                    <span className={styles.ring} aria-hidden="true" />
                    <span className={styles.tag}>
                      <b>{l.name.replace(/^Kos\s+/i, '')}</b>
                      <span>{l.district ?? l.city}</span>
                      <span className={`num ${styles.tagPrice}`}>{formatRupiah(l.minPrice)}</span>
                    </span>
                  </Link>
                </li>
              ))}
        </ul>
      </div>
      <figcaption className={styles.rackNote}>Kunci kuning = masih ada kamar kosong. Pilih salah satu untuk melihat kamarnya.</figcaption>
    </figure>
  );
}

export function LandingPage() {
  const locations = useQuery({ queryKey: ['locations'], queryFn: api.locations });
  const stats = useQuery({ queryKey: ['stats'], queryFn: api.stats });
  const available = useQuery({
    queryKey: ['listings', 'landing'],
    queryFn: () => api.listings({ available: 'true', sort: 'rating_desc', pageSize: 6 }),
  });

  const chips = (locations.data?.cities ?? [])
    .flatMap((c) => c.districts.map((d) => ({ city: c.name, ...d })))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const listings = available.data?.items ?? [];

  return (
    <>
      <section className={`tegel-band ${styles.hero}`} aria-labelledby="hero-title">
        <div className={`container ${styles.heroInner}`}>
          <div className={styles.copy}>
            <h1 id="hero-title" className={styles.title}>
              Kamar kosong yang benar-benar kosong.
            </h1>
            <p className={styles.lede}>
              Lihat kamar yang tersedia hari ini, bandingkan harga dan fasilitas, lalu ajukan sewa langsung ke pemilik —
              tagihan bulanan dan chat dengan pemilik juga di sini.
            </p>
            <SearchBar locations={locations.data} />
            {chips.length > 0 && (
              <ul className={styles.chips} aria-label="Pencarian cepat per kecamatan">
                {chips.map((c) => (
                  <li key={`${c.city}-${c.name}`}>
                    <Link to={`/cari?city=${encodeURIComponent(c.city)}&district=${encodeURIComponent(c.name)}`}>
                      {c.name}
                      <span className="num">{c.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <p className={styles.stat}>
              <span className={`num ${styles.statValue}`}>{stats.data ? stats.data.availableRooms : '–'}</span>
              <span>
                {stats.data
                  ? `kamar siap ditempati dari ${stats.data.houses} kos di ${stats.data.cities} kota`
                  : 'Memuat data kamar…'}
              </span>
            </p>
          </div>
          <KeyRack listings={listings} loading={available.isPending} />
        </div>
      </section>

      <section className={`container ${styles.section}`} aria-labelledby="tersedia">
        <div className={styles.sectionHead}>
          <div>
            <h2 id="tersedia" className={styles.h2}>
              Masih ada kamar kosong
            </h2>
            <p className={styles.sub}>Diurutkan dari ulasan terbaik. Status kamar diperbarui langsung oleh pemilik.</p>
          </div>
          <Link to="/cari?available=true" className={styles.more}>
            Lihat semua kos
          </Link>
        </div>
        {available.isError ? (
          <p className={styles.error}>Daftar kos belum bisa dimuat. Periksa koneksi, lalu muat ulang halaman.</p>
        ) : (
          <div className={styles.grid}>
            {available.isPending
              ? Array.from({ length: 3 }, (_, i) => <ListingCardSkeleton key={i} />)
              : listings.map((l) => <ListingCard key={l.id} listing={l} />)}
          </div>
        )}
      </section>

      <section id="cara-memesan" className={`container ${styles.steps}`} aria-labelledby="cara-title">
        <h2 id="cara-title" className={styles.h2}>
          Dari cari sampai pindah
        </h2>
        <ol className={styles.stepList}>
          <li>
            <h3>Pilih kamar</h3>
            <p>Saring per kecamatan, harga, lama sewa, dan fasilitas. Lihat di peta, bandingkan sampai 3 kos.</p>
          </li>
          <li>
            <h3>Ajukan sewa</h3>
            <p>Tentukan tanggal masuk dan lama sewa. Tanya pemilik lewat chat. Pemilik menjawab dalam 48 jam.</p>
          </li>
          <li>
            <h3>Bayar bulan pertama</h3>
            <p>Setelah diterima, bayar sewa bulan pertama + deposit dalam 24 jam. Kamar terkunci untukmu.</p>
          </li>
          <li>
            <h3>Tinggal tenang</h3>
            <p>Tagihan bulan berikutnya muncul di dasbormu lengkap dengan jatuh temponya. Tidak ada yang terlewat.</p>
          </li>
        </ol>
      </section>

      <section className="container" aria-labelledby="pemilik-title">
        <div className={styles.owner}>
          <div>
            <h2 id="pemilik-title" className={styles.h2}>
              Punya kos? Isi kamar kosongmu.
            </h2>
            <p className={styles.ownerBody}>
              Kelola kamar, pengajuan sewa, tagihan penghuni, dan chat dari satu dasbor. Listing baru ditinjau tim kami
              sebelum tayang.
            </p>
          </div>
          <Link to="/pemilik" className={styles.ownerCta}>
            Daftarkan kos
          </Link>
        </div>
      </section>
    </>
  );
}
