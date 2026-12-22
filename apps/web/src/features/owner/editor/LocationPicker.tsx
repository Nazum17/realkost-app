import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import f from '../../../components/form.module.css';
import { LocationStatusNote } from '../../../components/LocationConsent';
import { cityCenter } from '../../../lib/city-centers';
import { isInIndonesia, type LatLng } from '../../../lib/geo';
import { useMyLocation } from '../../../lib/useMyLocation';
import s from './LocationPicker.module.css';

interface Props {
  value: LatLng | null;
  city: string;
  onChange: (v: LatLng | null) => void;
  disabled?: boolean;
}

const OUTSIDE = 'Titik lokasi harus berada di wilayah Indonesia.';
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const toLatLng = (p: { lat: number; lng: number }): LatLng => ({ lat: round6(p.lat), lng: round6(p.lng) });

/**
 * Peta OpenStreetMap untuk menandai titik kos. Dimuat malas (React.lazy) hanya di editor pemilik,
 * sehingga Leaflet tidak ikut diunduh pengunjung marketplace.
 */
export default function LocationPicker({ value, city, onChange, disabled = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const pin = useRef<L.Marker | null>(null);
  const latest = useRef({ value, onChange, disabled });
  latest.current = { value, onChange, disabled };
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const loc = useMyLocation();

  /** Validasi lalu kirim titik baru; false bila ditolak (di luar Indonesia). */
  const place = useRef((p: { lat: number; lng: number }) => {
    if (latest.current.disabled) return false;
    const next = toLatLng(p);
    if (!isInIndonesia(next)) {
      setError(OUTSIDE);
      return false;
    }
    setError(null);
    latest.current.onChange(next);
    return true;
  });

  // Buat peta sekali.
  useEffect(() => {
    if (!box.current) return;
    const start = latest.current.value ? { center: latest.current.value, zoom: 17 } : cityCenter(city);
    const m = L.map(box.current, { scrollWheelZoom: false }).setView([start.center.lat, start.center.lng], start.zoom);
    m.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => place.current(e.latlng));
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      pin.current = null;
    };
    // Peta hanya dibuat sekali; perubahan nilai disinkronkan oleh efek di bawah.
  }, []);

  // Sinkronkan pin dengan nilai.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!value) {
      pin.current?.remove();
      pin.current = null;
      return;
    }
    if (pin.current) {
      pin.current.setLatLng([value.lat, value.lng]);
      return;
    }
    const icon = L.divIcon({ className: s.pin, html: '<span></span>', iconSize: [30, 42], iconAnchor: [15, 42] });
    const marker = L.marker([value.lat, value.lng], { icon, draggable: !disabled, title: 'Titik lokasi kos', alt: 'Titik lokasi kos' }).addTo(m);
    marker.on('dragend', () => {
      const back = latest.current.value;
      if (!place.current(marker.getLatLng()) && back) marker.setLatLng([back.lat, back.lng]);
    });
    pin.current = marker;
  }, [value, disabled]);

  // Belum ada titik: ikuti kota yang diketik bila kotanya dikenal.
  useEffect(() => {
    if (latest.current.value || !map.current) return;
    const c = cityCenter(city);
    if (c.zoom > 5) map.current.setView([c.center.lat, c.center.lng], c.zoom);
  }, [city]);

  // "Pakai lokasi saya": tunggu hasil alur izin (dialog penjelasan dulu, lalu browser).
  useEffect(() => {
    if (!waiting) return;
    if (loc.status === 'ready' && loc.position) {
      setWaiting(false);
      if (place.current(loc.position)) map.current?.setView([loc.position.lat, loc.position.lng], 17);
    } else if (loc.status !== 'consent' && loc.status !== 'locating') {
      setWaiting(false);
    }
  }, [waiting, loc.status, loc.position]);

  function pickMyLocation() {
    if (loc.status === 'ready' && loc.position) {
      if (place.current(loc.position)) map.current?.setView([loc.position.lat, loc.position.lng], 17);
      return;
    }
    setWaiting(true);
    loc.ask();
  }

  return (
    <div className={s.picker}>
      <p className={s.hint}>Tandai pintu masuk kos. Penyewa akan diarahkan ke titik ini. Klik peta atau geser pin.</p>
      <div ref={box} className={s.map} role="application" aria-label="Peta untuk menandai titik lokasi kos" />
      <div className={s.bar}>
        <span className={s.coords}>
          {value ? (
            <>
              Titik: <span className="num">{value.lat.toFixed(6)}, {value.lng.toFixed(6)}</span>
            </>
          ) : (
            'Belum ada titik.'
          )}
        </span>
        <div className={s.buttons}>
          {loc.status !== 'unsupported' && (
            <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={pickMyLocation} disabled={waiting}>
              {waiting ? 'Membaca lokasi…' : 'Pakai lokasi saya'}
            </button>
          )}
          {value && (
            <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={() => { setError(null); onChange(null); }}>
              Hapus titik
            </button>
          )}
        </div>
      </div>
      {waiting || loc.status === 'denied' || loc.status === 'error' ? <LocationStatusNote /> : null}
      {error && <p className={f.error} role="alert">{error}</p>}
    </div>
  );
}
