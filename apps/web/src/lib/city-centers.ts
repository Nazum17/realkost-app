/** Titik awal peta di editor pemilik: pusat kota (perkiraan) atau tengah Indonesia. */
import type { LatLng } from './geo';

const CENTERS: Record<string, LatLng> = {
  malang: { lat: -7.9666, lng: 112.6326 },
  bandung: { lat: -6.9175, lng: 107.6191 },
  yogyakarta: { lat: -7.7956, lng: 110.3695 },
  pekanbaru: { lat: 0.5071, lng: 101.4478 },
  jakarta: { lat: -6.2088, lng: 106.8456 },
  surabaya: { lat: -7.2575, lng: 112.7521 },
  semarang: { lat: -6.9667, lng: 110.4167 },
  depok: { lat: -6.4025, lng: 106.7942 },
  bogor: { lat: -6.595, lng: 106.8166 },
  denpasar: { lat: -8.6705, lng: 115.2126 },
  medan: { lat: 3.5952, lng: 98.6722 },
  makassar: { lat: -5.1477, lng: 119.4327 },
};

const INDONESIA = { center: { lat: -2.5, lng: 118 }, zoom: 5 };

export function cityCenter(city: string): { center: LatLng; zoom: number } {
  const key = city.trim().toLowerCase().replace(/^(kota|kabupaten)\s+/, '');
  const center = CENTERS[key];
  return center ? { center, zoom: 13 } : INDONESIA;
}
