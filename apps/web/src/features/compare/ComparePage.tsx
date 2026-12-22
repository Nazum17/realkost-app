import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, type CompareItem } from '../../lib/api';
import { bestIndexes, COMPARE_MAX, facilityUnion, useCompare } from '../../lib/compare';
import { formatRating, formatRupiah } from '../../lib/format';
import { addressQuery, distanceKm, formatDistance, mapsSearchUrl } from '../../lib/geo';
import { useMyLocation } from '../../lib/useMyLocation';
import { ErrorState } from '../../components/ErrorState';
import { LocationStatusNote } from '../../components/LocationConsent';
import { Photo } from '../../components/Photo';
import f from '../../components/form.module.css';
import s from './Compare.module.css';

export function ComparePage() {
  const { ids, remove } = useCompare();
  const [notice, setNotice] = useState(false);
  const q = useQuery({
    queryKey: ['compare', ids],
    queryFn: () => api.compare(ids),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
  });

  // Kos yang sudah tidak tayang: hapus dari daftar di perangkat, lalu beri tahu.
  const missingKey = q.data?.missingIds.join(',') ?? '';
  useEffect(() => {
    if (!missingKey) return;
    missingKey.split(',').forEach(remove);
    setNotice(true);
  }, [missingKey]);

  const byId = new Map(q.data?.items.map((i) => [i.id, i]));
  const items = ids.flatMap((id) => byId.get(id) ?? []);

  let body: ReactNode;
  if (ids.length < 2) {
    body = (
      <div className={s.empty}>
        <div className={s.emptySlots} aria-hidden="true">
          <span>{ids.length >= 1 ? '1' : '+'}</span>
          <span>+</span>
          <span>+</span>
        </div>
        <div>
          <p>{ids.length === 1 ? 'Tambah satu kos lagi untuk mulai membandingkan.' : 'Pilih minimal 2 kos untuk dibandingkan.'}</p>
          <p className={s.emptyHint}>Tekan <b>+ Bandingkan</b> di kartu atau halaman kos. Kamu bisa membandingkan sampai {COMPARE_MAX} kos sekaligus.</p>
        </div>
        <Link to="/cari" className={f.button}>
          Cari kos
        </Link>
      </div>
    );
  } else if (q.isError) {
    body = <ErrorState message={q.error.message} retry={() => q.refetch()} />;
  } else if (items.length < ids.length) {
    body = <p className={s.loading}>Memuat perbandingan…</p>;
  } else {
    body = <CompareTable items={items} onRemove={remove} />;
  }

  return (
    <div className={`container ${s.page}`}>
      <header className={s.head}>
        <h1 className={s.title}>Bandingkan kos</h1>
        <p className={s.lede}>Harga, kamar kosong, rating, jarak, dan fasilitas berdampingan.</p>
      </header>
      {notice && (
        <p className={f.info} role="status">
          Beberapa kos sudah tidak tayang dan dihapus dari perbandingan.
        </p>
      )}
      {body}
    </div>
  );
}

function CompareTable({ items, onRemove }: { items: CompareItem[]; onRemove: (id: string) => void }) {
  const loc = useMyLocation();
  const here = loc.status === 'ready' ? loc.position : null;
  const distances = items.map((i) => (here && i.location ? distanceKm(here, i.location) : null));
  const facilities = facilityUnion(items);
  const cheapest = bestIndexes(items.map((i) => i.minPrice), 'min');
  const topRated = bestIndexes(items.map((i) => i.rating), 'max');
  const nearest = bestIndexes(distances, 'min');

  const cell = (i: number, best: Set<number>, tag: string, content: ReactNode) => (
    <td key={i} className={best.has(i) ? s.best : undefined}>
      {content}
      {best.has(i) && <span className={s.bestTag}>{tag}</span>}
    </td>
  );

  return (
    <div className={s.scroll} role="region" aria-label="Tabel perbandingan kos" tabIndex={0}>
      <table className={s.table}>
        <caption className="visually-hidden">Perbandingan {items.length} kos</caption>
        <thead>
          <tr>
            <td className={s.corner} />
            {items.map((i) => (
              <th key={i.id} scope="col" className={s.kos}>
                <Photo src={i.coverPhotoUrl} seed={i.id} sample={i.isSample} alt={`Foto ${i.name}`} width={480} className={s.kosPhoto} />
                <Link to={`/kos/${i.id}`} className={s.kosName}>
                  {i.name}
                </Link>
                {i.type && <span className={s.kosType} data-type={i.type}>Kos {i.type}</span>}
                <button type="button" className={s.kosRemove} onClick={() => onRemove(i.id)}>
                  Hapus<span className="visually-hidden"> {i.name} dari perbandingan</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Lokasi</th>
            {items.map((i) => (
              <td key={i.id}>
                {[i.district, i.city].filter(Boolean).join(', ')}
                <span className={s.small}>{i.address}</span>
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row">Harga / bulan</th>
            {items.map((i, n) =>
              cell(
                n,
                cheapest,
                'termurah',
                <span className="num">
                  {formatRupiah(i.minPrice)}
                  {i.maxPrice != null && i.maxPrice !== i.minPrice && <> – {formatRupiah(i.maxPrice)}</>}
                </span>,
              ),
            )}
          </tr>
          <tr>
            <th scope="row">Kamar kosong</th>
            {items.map((i) => (
              <td key={i.id} className={i.availableRooms > 0 ? undefined : s.muted}>
                {i.availableRooms > 0 ? `${i.availableRooms} dari ${i.totalRooms} kamar` : 'Penuh'}
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row">Rating</th>
            {items.map((i, n) =>
              cell(
                n,
                topRated,
                'tertinggi',
                i.rating != null ? (
                  <>
                    <span aria-hidden="true">★</span> {formatRating(i.rating)} <span className={s.muted}>({i.reviewCount} ulasan)</span>
                  </>
                ) : (
                  <span className={s.muted}>Belum ada ulasan</span>
                ),
              ),
            )}
          </tr>
          <tr>
            <th scope="row">Jarak dari kamu</th>
            {here ? (
              items.map((i, n) =>
                cell(n, nearest, 'terdekat', distances[n] != null ? formatDistance(distances[n]) : <span className={s.muted}>Titik belum ditandai pemilik</span>),
              )
            ) : (
              <td colSpan={items.length}>
                <div className={`${s.stickyCell} ${s.afterAspect}`}>
                  {loc.status === 'unsupported' ? (
                    <span className={s.muted}>Browser ini tidak bisa membaca lokasi.</span>
                  ) : (
                    loc.status !== 'locating' && (
                      <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={loc.ask}>
                        Izinkan lokasi
                      </button>
                    )
                  )}
                  <LocationStatusNote />
                </div>
              </td>
            )}
          </tr>
          <tr className={s.group}>
            <th scope="rowgroup" colSpan={items.length + 1}>
              <span className={s.stickyCell}>Fasilitas</span>
            </th>
          </tr>
          {facilities.length === 0 ? (
            <tr>
              <th scope="row">Fasilitas</th>
              <td colSpan={items.length} className={s.muted}>
                Belum ada data fasilitas.
              </td>
            </tr>
          ) : (
            facilities.map((name) => (
              <tr key={name} className={s.facility}>
                <th scope="row">{name}</th>
                {items.map((i) => {
                  const has = i.houseFacilities.includes(name) || i.roomFacilities.includes(name);
                  return (
                    <td key={i.id} className={has ? s.yes : s.no}>
                      <span aria-hidden="true">{has ? '✓' : '✗'}</span>
                      <span className="visually-hidden">{has ? 'Ada' : 'Tidak ada'}</span>
                    </td>
                  );
                })}
              </tr>
            ))
          )}
          <tr className={s.actionsRow}>
            <th scope="row">
              Aksi
            </th>
            {items.map((i) => (
              <td key={i.id}>
                <div className={s.cellActions}>
                  <Link to={`/kos/${i.id}`} className={`${f.button} ${f.small}`}>
                    Lihat detail
                  </Link>
                  <a href={mapsSearchUrl(i.location ?? addressQuery(i))} target="_blank" rel="noopener noreferrer" className={`${f.buttonGhost} ${f.small}`}>
                    Buka di Maps
                  </a>
                </div>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
