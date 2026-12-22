import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ListingSummary } from '../../lib/api';
import { formatRupiah, formatShortRupiah } from '../../lib/format';
import s from './SearchMap.module.css';

interface Props {
  items: ListingSummary[];
  activeId: string | null;
  onActivate: (id: string | null) => void;
}

const INDONESIA: L.LatLngBoundsExpression = [[-8.9, 95.5], [5.5, 140.5]];
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * Peta hasil pencarian (OpenStreetMap). Penanda = harga mulai/bulan, warna = tipe kos.
 * Dimuat malas hanya di halaman pencarian. Kos tanpa titik lokasi tidak ditampilkan di peta
 * (kami tidak menebak koordinat).
 */
/** Arahkan peta ke semua titik; bila wadah belum punya ukuran (tersembunyi), tandai untuk nanti. */
function fitTo(m: L.Map, el: HTMLElement, pts: L.LatLngTuple[], pending: { current: boolean }) {
  if (!el.clientWidth || !el.clientHeight) {
    pending.current = true;
    return;
  }
  pending.current = false;
  if (pts.length === 1) m.setView(pts[0]!, 15);
  else if (pts.length > 1) m.fitBounds(pts, { padding: [48, 48], maxZoom: 15 });
  else m.fitBounds(INDONESIA);
}

export default function SearchMap({ items, activeId, onActivate }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const navigate = useNavigate();
  // Titik yang harus terlihat. Di HP peta dibuat saat kolomnya masih tersembunyi (ukuran 0),
  // sehingga penyesuaian zoom ditunda sampai peta benar-benar tampil.
  const points = useRef<L.LatLngTuple[]>([]);
  const pendingFit = useRef(true);
  const latest = useRef({ onActivate, navigate });
  latest.current = { onActivate, navigate };

  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { scrollWheelZoom: true, zoomControl: true }).fitBounds(INDONESIA);
    m.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const el = box.current;
    const ro = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      m.invalidateSize();
      if (pendingFit.current) fitTo(m, el, points.current, pendingFit);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      layer.current = null;
      markers.current.clear();
    };
  }, []);

  // Penanda ulang setiap hasil berubah; peta menyesuaikan ke semua titik.
  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    markers.current.clear();
    const pts: L.LatLngTuple[] = [];
    for (const it of items) {
      if (!it.location) continue;
      const pos: L.LatLngTuple = [it.location.lat, it.location.lng];
      pts.push(pos);
      const full = it.availableRooms === 0;
      const icon = L.divIcon({
        className: '',
        html: `<span class="${s.pin} ${s[`t${it.type ?? 'Campur'}`]} ${full ? s.full : ''}">${formatShortRupiah(it.minPrice)}</span>`,
        iconSize: undefined,
        iconAnchor: [0, 0],
      });
      const mk = L.marker(pos, { icon, keyboard: true, title: `${it.name}, mulai ${formatRupiah(it.minPrice)} per bulan`, riseOnHover: true })
        .bindPopup(
          `<a class="${s.popup}" href="/kos/${encodeURIComponent(it.id)}"><b>${esc(it.name)}</b><span>${esc([it.district, it.city].filter(Boolean).join(', '))}</span>` +
            `<span class="${s.popupPrice}">${formatRupiah(it.minPrice)} /bulan · ${full ? 'penuh' : `${it.availableRooms} kamar kosong`}</span></a>`,
          { closeButton: false, offset: [0, -8] },
        )
        .on('mouseover', () => latest.current.onActivate(it.id))
        .on('mouseout', () => latest.current.onActivate(null))
        .on('popupopen', (e) => {
          const a = (e.popup.getElement() as HTMLElement | undefined)?.querySelector('a');
          a?.addEventListener('click', (ev) => {
            ev.preventDefault();
            latest.current.navigate(`/kos/${it.id}`);
          }, { once: true });
        });
      mk.addTo(g);
      markers.current.set(it.id, mk);
    }
    points.current = pts;
    if (box.current) fitTo(m, box.current, pts, pendingFit);
  }, [items]);

  // Sorot penanda kos yang sedang disorot di daftar.
  useEffect(() => {
    for (const [id, mk] of markers.current) {
      const el = mk.getElement()?.firstElementChild;
      el?.classList.toggle(s.active!, id === activeId);
      mk.setZIndexOffset(id === activeId ? 1000 : 0);
    }
  }, [activeId, items]);

  const mapped = items.filter((i) => i.location).length;
  return (
    <div className={s.wrap}>
      <div ref={box} className={s.map} role="region" aria-label="Peta hasil pencarian" />
      <p className={s.legend}>
        <span><i className={`${s.dot} ${s.tPutra}`} />Putra</span>
        <span><i className={`${s.dot} ${s.tPutri}`} />Putri</span>
        <span><i className={`${s.dot} ${s.tCampur}`} />Campur</span>
        {mapped < items.length && <span className={s.missing}>{items.length - mapped} kos belum bertitik lokasi</span>}
      </p>
    </div>
  );
}
