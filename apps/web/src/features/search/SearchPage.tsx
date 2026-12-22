import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { formatShortRupiah } from '../../lib/format';
import { ListingRow, ListingRowSkeleton } from '../../components/ListingRow';
import { FilterPill } from '../../components/FilterPill';
import { LocationStatusNote } from '../../components/LocationConsent';
import { CompareToggle } from '../../components/CompareToggle';
import { useMyLocation } from '../../lib/useMyLocation';
import styles from './SearchPage.module.css';

const SearchMap = lazy(() => import('./SearchMap'));

const PRICE_STEPS = [500_000, 750_000, 1_000_000, 1_250_000, 1_500_000, 2_000_000, 2_500_000, 3_500_000];
const DURATIONS = [1, 3, 6, 12];
const SORTS = [
  { value: 'price_asc', label: 'Harga terendah' },
  { value: 'price_desc', label: 'Harga tertinggi' },
  { value: 'rating_desc', label: 'Rating tertinggi' },
  { value: 'newest', label: 'Baru tayang' },
];
const FILTER_KEYS = ['q', 'city', 'district', 'type', 'minPrice', 'maxPrice', 'months', 'facilities', 'available'];

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const selectedFacilities = get('facilities').split(',').filter(Boolean);

  const locations = useQuery({ queryKey: ['locations'], queryFn: api.locations });
  const facilities = useQuery({ queryKey: ['facilities'], queryFn: api.facilities });
  const loc = useMyLocation();
  // Urutan jarak hanya dipakai bila penyewa sudah mengizinkan lokasi (tidak pernah meminta otomatis).
  const wantsDistance = get('sort') === 'distance';
  const near = wantsDistance && loc.status === 'ready' ? loc.position : null;
  const query = Object.fromEntries([...FILTER_KEYS, 'sort'].map((k) => [k, get(k) || undefined]));
  if (wantsDistance && !near) delete query.sort;
  const results = useQuery({
    queryKey: ['listings', query, page, near],
    queryFn: () => api.listings({ ...query, page, pageSize: 24 }, near ?? undefined),
    placeholderData: keepPreviousData,
  });

  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'map'>('list');
  const urlQ = get('q');
  const [q, setQ] = useState(urlQ);
  useEffect(() => setQ(urlQ), [urlQ]);

  /** Ubah parameter; halaman kembali ke 1 kecuali yang diubah halaman itu sendiri. */
  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  }

  function toggleFacility(id: string) {
    const set = new Set(selectedFacilities);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    update({ facilities: [...set].join(',') });
  }

  function sortByDistance() {
    update({ sort: 'distance' });
    if (loc.status !== 'ready') loc.ask();
  }

  function onSubmitQuery(e: FormEvent) {
    e.preventDefault();
    update({ q: q.trim() });
  }

  const cities = locations.data?.cities ?? [];
  const districts = cities.find((c) => c.name === get('city'))?.districts ?? [];
  const activeCount = FILTER_KEYS.filter((k) => get(k) && k !== 'q').length;
  const data = results.data;
  const items = data?.items ?? [];

  const priceLabel = get('minPrice') || get('maxPrice')
    ? `${get('minPrice') ? formatShortRupiah(Number(get('minPrice'))) : 'Rp0'} – ${get('maxPrice') ? formatShortRupiah(Number(get('maxPrice'))) : 'berapa pun'}`
    : '';
  const facilityNames = (facilities.data?.facilities ?? []).filter((f) => selectedFacilities.includes(f.id)).map((f) => f.name);

  return (
    <div className={styles.page}>
      <div className={`container ${styles.top}`}>
        <div className={styles.head}>
          <h1 className={styles.title}>{get('district') || get('city') ? `Kos di ${get('district') || get('city')}` : 'Cari kos'}</h1>
          <form className={styles.query} role="search" onSubmit={onSubmitQuery}>
            <label className="visually-hidden" htmlFor="q">
              Nama kos atau alamat
            </label>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="m20 20-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <input id="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama kos atau alamat" maxLength={80} />
            <button type="submit">Cari</button>
          </form>
        </div>

        <div className={`scroll-hint ${styles.pills}`} role="toolbar" aria-label="Filter pencarian">
          <button
            type="button"
            className={`${styles.toggle} ${get('available') === 'true' ? styles.toggleOn : ''}`}
            aria-pressed={get('available') === 'true'}
            onClick={() => update({ available: get('available') === 'true' ? '' : 'true' })}
          >
            <span aria-hidden="true" className={styles.toggleDot} />
            Ada kamar kosong
          </button>

          <FilterPill label="Lokasi" value={get('district') || get('city')}>
            {(close) => (
              <div className={styles.panel}>
                <label>
                  <span>Kota</span>
                  <select value={get('city')} onChange={(e) => update({ city: e.target.value, district: '' })}>
                    <option value="">Semua kota</option>
                    {cities.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name} ({c.count})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Kecamatan</span>
                  <select value={get('district')} disabled={!districts.length} onChange={(e) => update({ district: e.target.value })}>
                    <option value="">{get('city') ? 'Semua kecamatan' : 'Pilih kota dulu'}</option>
                    {districts.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name} ({d.count})
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className={styles.apply} onClick={close}>
                  Selesai
                </button>
              </div>
            )}
          </FilterPill>

          <FilterPill label="Tipe kos" value={get('type') ? `Kos ${get('type').toLowerCase()}` : ''}>
            {(close) => (
              <div className={styles.options}>
                {['', 'Putra', 'Putri', 'Campur'].map((t) => (
                  <button key={t || 'all'} type="button" aria-pressed={get('type') === t}
                    onClick={() => { update({ type: t }); close(); }}>
                    {t ? `Kos ${t.toLowerCase()}` : 'Semua tipe'}
                  </button>
                ))}
              </div>
            )}
          </FilterPill>

          <FilterPill label="Harga" value={priceLabel}>
            {(close) => (
              <div className={styles.panel}>
                <label>
                  <span>Paling murah</span>
                  <select value={get('minPrice')} onChange={(e) => update({ minPrice: e.target.value })}>
                    <option value="">Rp0</option>
                    {PRICE_STEPS.filter((p) => !get('maxPrice') || p < Number(get('maxPrice'))).map((p) => (
                      <option key={p} value={p}>{formatShortRupiah(p)}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Paling mahal</span>
                  <select value={get('maxPrice')} onChange={(e) => update({ maxPrice: e.target.value })}>
                    <option value="">Berapa pun</option>
                    {PRICE_STEPS.filter((p) => !get('minPrice') || p > Number(get('minPrice'))).map((p) => (
                      <option key={p} value={p}>{formatShortRupiah(p)}</option>
                    ))}
                  </select>
                </label>
                <p className={styles.panelNote}>Harga sewa per bulan, per kamar.</p>
                <button type="button" className={styles.apply} onClick={close}>
                  Selesai
                </button>
              </div>
            )}
          </FilterPill>

          <FilterPill label="Lama sewa" value={get('months') ? `Sewa ${get('months')} bulan` : ''}>
            {(close) => (
              <div className={styles.options}>
                <button type="button" aria-pressed={!get('months')} onClick={() => { update({ months: '' }); close(); }}>
                  Berapa pun
                </button>
                {DURATIONS.map((m) => (
                  <button key={m} type="button" aria-pressed={get('months') === String(m)}
                    onClick={() => { update({ months: String(m) }); close(); }}>
                    {m} bulan
                  </button>
                ))}
                <p className={styles.panelNote}>Hanya kos yang menerima sewa selama ini (minimal sewa kamar tidak lebih lama).</p>
              </div>
            )}
          </FilterPill>

          <FilterPill label="Fasilitas" value={facilityNames.length ? `${facilityNames.length} fasilitas` : ''}>
            {(close) => (
              <div className={styles.panel}>
                {(['Room', 'Public'] as const).map((type) => {
                  const list = facilities.data?.facilities.filter((f) => f.type === type) ?? [];
                  return list.length ? (
                    <fieldset key={type} className={styles.facilityGroup}>
                      <legend>{type === 'Room' ? 'Di kamar' : 'Fasilitas umum'}</legend>
                      <div className={styles.chips}>
                        {list.map((f) => (
                          <button key={f.id} type="button" aria-pressed={selectedFacilities.includes(f.id)} onClick={() => toggleFacility(f.id)}>
                            {f.name ?? 'Tanpa nama'}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  ) : null;
                })}
                <button type="button" className={styles.apply} onClick={close}>
                  Selesai
                </button>
              </div>
            )}
          </FilterPill>

          {activeCount > 0 && (
            <button type="button" className={styles.reset} onClick={() => setParams(get('q') ? { q: get('q') } : {})}>
              Hapus filter ({activeCount})
            </button>
          )}
        </div>
      </div>

      <div className={`container ${styles.layout} ${view === 'map' ? styles.showMap : ''}`}>
        <section className={styles.results} aria-live="polite" aria-busy={results.isFetching}>
          <div className={styles.resultsHead}>
            <p className={styles.count}>
              {data ? (
                <>
                  <b className="num">{data.total}</b> kos ditemukan
                </>
              ) : (
                'Mencari…'
              )}
            </p>
            <div className={styles.sortGroup}>
              {loc.status !== 'unsupported' &&
                (wantsDistance ? (
                  <button type="button" className={styles.nearButton} aria-pressed="true" onClick={() => update({ sort: '' })}>
                    Terdekat ✓
                  </button>
                ) : (
                  <button type="button" className={styles.nearButton} onClick={sortByDistance}>
                    Terdekat dariku
                  </button>
                ))}
              {!wantsDistance && (
                <label className={styles.sort}>
                  <span className="visually-hidden">Urutkan</span>
                  <select value={get('sort') || 'price_asc'} onChange={(e) => update({ sort: e.target.value })}>
                    {SORTS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          <div className={styles.locationBar}>
            <LocationStatusNote />
            {wantsDistance && loc.status === 'idle' && (
              <p className={styles.locationAsk}>
                Izinkan lokasi untuk mengurutkan dari yang terdekat.{' '}
                <button type="button" onClick={loc.ask}>
                  Izinkan lokasi
                </button>
              </p>
            )}
            {loc.status === 'ready' && (
              <p className={styles.locationAsk}>
                {near ? 'Diurutkan dari yang terdekat dengan lokasimu.' : 'Lokasimu tersimpan selama tab ini terbuka.'}{' '}
                <button type="button" onClick={() => { loc.forget(); if (wantsDistance) update({ sort: '' }); }}>
                  Lupakan lokasiku
                </button>
              </p>
            )}
          </div>

          {results.isError ? (
            <div className={styles.empty}>
              <h2>Hasil belum bisa dimuat</h2>
              <p>{results.error.message}</p>
              <button type="button" onClick={() => results.refetch()}>
                Coba lagi
              </button>
            </div>
          ) : results.isPending ? (
            <div className={styles.list}>
              {Array.from({ length: 4 }, (_, i) => (
                <ListingRowSkeleton key={i} />
              ))}
            </div>
          ) : items.length === 0 ? (
            activeCount === 0 && !get('q') ? (
              <div className={styles.empty}>
                <h2>Belum ada kos yang tayang</h2>
                <p>Kos muncul di sini setelah pemilik mendaftarkannya dan tim moderasi memeriksanya.</p>
                <Link to="/pemilik">Daftarkan kos kamu</Link>
              </div>
            ) : (
              <div className={styles.empty}>
                <h2>Tidak ada kos yang cocok</h2>
                <p>Coba naikkan batas harga, kurangi fasilitas, atau pilih kecamatan lain.</p>
                {activeCount > 0 && (
                  <button type="button" onClick={() => setParams({})}>
                    Hapus semua filter
                  </button>
                )}
              </div>
            )
          ) : (
            <div className={`${styles.list} ${results.isPlaceholderData ? styles.stale : ''}`}>
              {items.map((l) => (
                <ListingRow
                  key={l.id}
                  listing={l}
                  active={activeId === l.id}
                  onHover={setActiveId}
                  distanceKm={near ? l.distanceKm : undefined}
                  actions={<CompareToggle id={l.id} name={l.name} />}
                />
              ))}
            </div>
          )}

          {data && data.totalPages > 1 && (
            <nav className={styles.pager} aria-label="Halaman hasil">
              <button type="button" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
                Sebelumnya
              </button>
              <span className="num">
                Halaman {page} dari {data.totalPages}
              </span>
              <button type="button" disabled={page >= data.totalPages} onClick={() => update({ page: String(page + 1) })}>
                Berikutnya
              </button>
            </nav>
          )}
        </section>

        <aside className={styles.mapCol} aria-label="Peta">
          <Suspense fallback={<div className={styles.mapLoading}>Memuat peta…</div>}>
            <SearchMap items={items} activeId={activeId} onActivate={setActiveId} />
          </Suspense>
        </aside>
      </div>

      <button type="button" className={styles.viewSwitch} onClick={() => setView((v) => (v === 'list' ? 'map' : 'list'))}>
        {view === 'list' ? 'Lihat peta' : 'Lihat daftar'}
      </button>
    </div>
  );
}
