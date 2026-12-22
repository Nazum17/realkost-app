import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError, type ListingDetail, type Room } from '../../lib/api';
import { formatDate, formatRating, formatRupiah } from '../../lib/format';
import { addressQuery, distanceKm, formatDistance, mapsDirectionsUrl, mapsSearchUrl } from '../../lib/geo';
import { useMyLocation } from '../../lib/useMyLocation';
import { CompareToggle } from '../../components/CompareToggle';
import { useAuth } from '../auth/auth';
import { ReportDialog } from '../owner/OwnerReviewsPage';
import { BookingPanel } from './BookingPanel';
import { Gallery } from './Gallery';
import { NotFoundPage } from '../coming-soon/NotFoundPage';
import styles from './ListingPage.module.css';

const LocationMap = lazy(() => import('./LocationMap'));

export function ListingPage() {
  const { id = '' } = useParams();
  const listing = useQuery({ queryKey: ['listing', id], queryFn: () => api.listing(id) });

  if (listing.isError) {
    if (listing.error instanceof ApiError && (listing.error.status === 404 || listing.error.status === 400)) return <NotFoundPage />;
    return (
      <div className={`container ${styles.state}`}>
        <h1>Kos belum bisa dimuat</h1>
        <p>{listing.error.message}</p>
        <button type="button" onClick={() => listing.refetch()}>
          Coba lagi
        </button>
      </div>
    );
  }
  if (listing.isPending) {
    return (
      <div className={`container ${styles.state}`} aria-busy="true">
        <p>Memuat detail kos…</p>
      </div>
    );
  }
  return <ListingView data={listing.data} />;
}

function ListingView({ data }: { data: ListingDetail }) {
  const firstAvailable = data.rooms.find((r) => r.isAvailable);
  const [roomId, setRoomId] = useState(firstAvailable?.id ?? '');
  const [reporting, setReporting] = useState<{ id: string } | null>(null);
  const { account } = useAuth();
  const room = data.rooms.find((r) => r.id === roomId && r.isAvailable);
  const rating = formatRating(data.rating);

  const catalog = useQuery({ queryKey: ['facilities'], queryFn: api.facilities, staleTime: 60 * 60_000 });
  const shownRoom = room ?? firstAvailable ?? data.rooms[0];
  const roomFacilities = useMemo(
    () => [...new Set((shownRoom?.facilities ?? []).map((f) => f.name).filter((n): n is string => Boolean(n)))].sort((a, b) => a.localeCompare(b, 'id')),
    [shownRoom],
  );
  const missing = (type: 'Room' | 'Public', have: string[]) =>
    (catalog.data?.facilities ?? []).filter((f) => f.type === type && f.name && !have.includes(f.name)).map((f) => f.name!).sort((a, b) => a.localeCompare(b, 'id'));
  const houseFacilities = data.facilities.map((f) => f.name);


  return (
    <article className={`container ${styles.page}`}>
      <nav className={styles.crumbs} aria-label="Jejak halaman">
        <Link to="/cari">Cari kos</Link>
        <span aria-hidden="true">/</span>
        {data.city && <Link to={`/cari?city=${encodeURIComponent(data.city)}`}>{data.city}</Link>}
        <span aria-hidden="true">/</span>
        <span aria-current="page">{data.name}</span>
      </nav>

      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>{data.name}</h1>
          <p className={styles.sub}>
            {data.type && <span className={styles.type} data-type={data.type}>Kos {data.type}</span>}
            <span>{data.address}</span>
          </p>
        </div>
        <div className={styles.headSide}>
          <p className={styles.rating}>
            {rating ? (
              <>
                <span aria-hidden="true">★</span> <b>{rating}</b> dari {data.reviewCount} ulasan
              </>
            ) : (
              'Belum ada ulasan'
            )}
          </p>
          <CompareToggle id={data.id} name={data.name} />
        </div>
      </header>

      {(data.source || (data.simulatedFields?.length ?? 0) > 0) && <SourceNote source={data.source ?? null} simulated={data.simulatedFields ?? []} />}

      <Gallery photos={data.photos} seed={data.id} name={data.name} sample={data.isSample} />

      <dl className={styles.facts}>
        <div>
          <dt>Kamar kosong</dt>
          <dd><b className="num">{data.availableRooms}</b> dari {data.totalRooms}</dd>
        </div>
        <div>
          <dt>Harga</dt>
          <dd className="num">{data.minPrice != null ? formatRupiah(data.minPrice) : '-'}{data.maxPrice && data.maxPrice !== data.minPrice ? ` sampai ${formatRupiah(data.maxPrice)}` : ''}</dd>
        </div>
        <div>
          <dt>Deposit</dt>
          <dd className="num">{data.deposit > 0 ? formatRupiah(data.deposit) : 'Tanpa deposit'}</dd>
        </div>
        <div>
          <dt>Sewa minimal</dt>
          <dd>{Math.min(...data.rooms.map((r) => r.minRentMonths), 12) || 1} bulan</dd>
        </div>
      </dl>

      <div className={styles.layout}>
        <div className={styles.content}>
          {data.description && (
            <section className={styles.block}>
              <h2>Tentang kos ini</h2>
              <p className={styles.description}>{data.description}</p>
            </section>
          )}

          <section className={styles.block} aria-labelledby="kamar">
            <h2 id="kamar">Pilih kamar</h2>
            <p className={styles.hint}>
              {data.availableRooms > 0
                ? `${data.availableRooms} dari ${data.totalRooms} kamar masih kosong.`
                : 'Semua kamar sedang terisi. Hubungi pemilik untuk menanyakan kamar berikutnya.'}
            </p>
            <div className={styles.rooms} role="radiogroup" aria-labelledby="kamar">
              {data.rooms.map((r) => (
                <RoomOption key={r.id} room={r} selected={r.id === roomId} onSelect={() => setRoomId(r.id)} />
              ))}
            </div>
          </section>

          {(houseFacilities.length > 0 || roomFacilities.length > 0) && (
            <section className={styles.block} aria-labelledby="fasilitas">
              <h2 id="fasilitas">Fasilitas</h2>
              <div className={styles.facilityGroups}>
                <FacilityList title="Fasilitas umum" have={houseFacilities} lack={missing('Public', houseFacilities)} />
                {shownRoom && (
                  <FacilityList title={`Kamar ${shownRoom.number ?? shownRoom.id}`} have={roomFacilities} lack={missing('Room', roomFacilities)} />
                )}
              </div>
              <p className={styles.hint}>Fasilitas kamar mengikuti kamar yang dipilih. Tanyakan lewat chat bila ada yang belum tercantum.</p>
            </section>
          )}

          {(data.rules || data.extraInfo) && (
            <section className={styles.block}>
              <h2>Aturan & informasi penting</h2>
              {data.rules && <p className={styles.description}>{data.rules}</p>}
              {data.extraInfo && <p className={`${styles.description} ${styles.hint}`}>{data.extraInfo}</p>}
            </section>
          )}

          <LocationBlock data={data} />

          <section className={styles.block} aria-labelledby="ulasan">
            <h2 id="ulasan">Ulasan penyewa</h2>
            {data.reviews.length === 0 ? (
              <p className={styles.hint}>Belum ada ulasan. Ulasan hanya bisa ditulis oleh penyewa yang pernah tinggal di sini.</p>
            ) : (
              <ul className={styles.reviews}>
                {data.reviews.map((r) => (
                  <li key={r.id}>
                    <div className={styles.reviewHead}>
                      <b>{r.author}</b>
                      <span className={styles.stars} aria-label={`Rating ${r.rating} dari 5`}>
                        {'★'.repeat(r.rating)}
                        <span className={styles.starsOff}>{'★'.repeat(5 - r.rating)}</span>
                      </span>
                    </div>
                    {r.comment && <p>{r.comment}</p>}
                    <time dateTime={r.date}>{formatDate(r.date)}</time>
                    {r.ownerReply && (
                      <blockquote className={styles.ownerReply}>
                        <b>Balasan pemilik</b>
                        {r.ownerReply.text}
                      </blockquote>
                    )}
                    {account?.type === 'customer' && (
                      <button type="button" className={styles.reportLink} onClick={() => setReporting({ id: r.id })}>Laporkan ulasan</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className={styles.aside} aria-label="Ajukan sewa" id="sewa">
          <BookingPanel key={room?.id ?? 'none'} data={data} room={room} />
        </aside>
      </div>
      <div className={styles.mobileBar}>
        <p>
          <b className="num">{formatRupiah(room?.monthlyPrice ?? data.minPrice ?? 0)}</b>
          <span>/bulan{room ? `, kamar ${room.number ?? room.id}` : ''}</span>
        </p>
        <a href="#sewa">{data.availableRooms > 0 ? 'Ajukan sewa' : 'Lihat detail'}</a>
      </div>
      <ReportDialog review={reporting} as="customer" onClose={() => setReporting(null)} />
    </article>
  );
}

function RoomOption({ room, selected, onSelect }: { room: Room; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={!room.isAvailable}
      onClick={onSelect}
      className={`${styles.room} ${selected ? styles.roomSelected : ''}`}
    >
      <span className={styles.roomTop}>
        <b>Kamar {room.number ?? room.id}{room.type && <small className={styles.roomTypeTag}>{room.type}</small>}</b>
        <span className={room.isAvailable ? styles.free : styles.taken}>{room.isAvailable ? 'Kosong' : room.status === 'Unavailable' ? 'Perbaikan' : 'Ditempati'}</span>
      </span>
      {room.occupancy?.state === 'occupied' && (
        <span className={styles.roomMeta}>{room.occupancy.end ? `Ditempati sampai ${formatDate(room.occupancy.end)}` : 'Ditempati, masa sewa masih berjalan'}</span>
      )}
      <span className={styles.roomMeta}>
        {[room.floor != null && `Lantai ${room.floor}`, room.size, `maks. ${room.maxOccupancy} orang`, room.minRentMonths > 1 && `min. ${room.minRentMonths} bulan`]
          .filter(Boolean)
          .join(', ')}
      </span>
      {room.isAvailable && room.bookedRanges.length > 0 && (
        <span className={styles.roomBooked}>Sudah dipesan mulai {formatDate([...room.bookedRanges].sort((a, b) => a.start.localeCompare(b.start))[0]!.start)}</span>
      )}
      <span className={`num ${styles.roomPrice}`}>{formatRupiah(room.monthlyPrice)}</span>
    </button>
  );
}

/** Alamat + tombol Google Maps (titik kos, atau teks alamat bila pemilik belum menandai titik). */
function LocationBlock({ data }: { data: ListingDetail }) {
  const me = useMyLocation();
  const target = data.location ?? addressQuery(data);
  const away = me.status === 'ready' && me.position && data.location ? distanceKm(me.position, data.location) : null;
  return (
    <section className={styles.block} aria-labelledby="lokasi">
      <h2 id="lokasi">Lokasi</h2>
      <p>
        {data.address}
        {data.district && `, ${data.district}`}
        {data.city && `, ${data.city}`}
      </p>
      {away !== null && <p className={styles.distance}>{formatDistance(away)} dari kamu</p>}
      {data.location && (
        <Suspense fallback={<div className={styles.mapFallback} />}>
          <LocationMap at={data.location} name={data.name} />
        </Suspense>
      )}
      <div className={styles.mapLinks}>
        <a href={mapsSearchUrl(target)} target="_blank" rel="noopener noreferrer">
          Buka di Google Maps
        </a>
        <a href={mapsDirectionsUrl(target)} target="_blank" rel="noopener noreferrer">
          Petunjuk arah
        </a>
      </div>
      {!data.location && <p className={styles.hint}>Pemilik belum menandai titik lokasi, jadi Google Maps mencari berdasarkan alamat.</p>}
    </section>
  );
}

function FacilityList({ title, have, lack }: { title: string; have: string[]; lack: string[] }) {
  if (!have.length && !lack.length) return null;
  return (
    <div className={styles.facilityGroup}>
      <h3>{title}</h3>
      {have.length > 0 ? (
        <ul className={styles.facilities}>
          {have.map((f) => (
            <li key={f} className={styles.has}><span aria-hidden="true">✓</span>{f}</li>
          ))}
        </ul>
      ) : (
        <p className={styles.hint}>Pemilik belum mencantumkan fasilitas.</p>
      )}
      {lack.length > 0 && <p className={styles.lackLine}><b>Tidak tercantum:</b> {lack.join(', ')}</p>}
    </div>
  );
}

const SIMULATED_LABEL: Record<string, string> = {
  harga: 'harga', kamar: 'jumlah & nomor kamar', kapasitas: 'kapasitas', fasilitas: 'fasilitas', tipe: 'tipe penghuni',
  deskripsi: 'deskripsi', aturan: 'aturan kos', deposit: 'deposit',
};

/** Asal data properti nyata dan bagian yang masih simulasi demo — ditampilkan terbuka, bukan disembunyikan. */
function SourceNote({ source, simulated }: { source: { note: string; url: string | null } | null; simulated: string[] }) {
  return (
    <aside className={styles.sourceNote} aria-label="Asal data">
      {source && (
        <p>
          {source.note}{' '}
          {source.url && <a href={source.url} target="_blank" rel="noopener noreferrer">Lihat di Google Maps</a>}
        </p>
      )}
      {simulated.length > 0 && (
        <p><b>Data simulasi demo:</b> {simulated.map((f) => SIMULATED_LABEL[f] ?? f).join(', ')}. Akun pemilik di RealKost adalah akun demo, bukan identitas pemilik asli.</p>
      )}
    </aside>
  );
}
