import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import type { LatLng } from '../../lib/geo';
import s from './LocationMap.module.css';

/** Peta kecil titik kos (OpenStreetMap). Gulir halaman tidak memperbesar peta; zoom lewat tombol atau cubit. */
export default function LocationMap({ at, name }: { at: LatLng; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { scrollWheelZoom: false, zoomControl: true }).setView([at.lat, at.lng], 16);
    m.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    L.marker([at.lat, at.lng], {
      icon: L.divIcon({ className: '', html: `<span class="${s.pin}" aria-hidden="true"></span>`, iconSize: undefined, iconAnchor: [0, 0] }),
      title: name,
      keyboard: false,
    }).addTo(m);
    return () => { m.remove(); };
  }, [at.lat, at.lng, name]);
  return <div ref={box} className={s.map} role="img" aria-label={`Peta lokasi ${name}`} />;
}
