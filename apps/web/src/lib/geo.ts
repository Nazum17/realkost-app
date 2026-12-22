/** Jarak, format, dan link Google Maps (tanpa API key, gratis). */
export type LatLng = { lat: number; lng: number };

/** 3 desimal ≈ 100 m: cukup untuk jarak, tidak menunjuk rumah orang. */
export const roundCoord = (n: number) => Math.round(n * 1000) / 1000;

const rad = (d: number) => (d * Math.PI) / 180;

/** Jarak garis lurus (km), haversine dengan radius bumi 6371 km. */
export function distanceKm(a: LatLng, b: LatLng): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

const fmt1 = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt0 = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

export function formatDistance(km: number): string {
  if (km < 0.1) return '< 0,1 km';
  return `± ${km >= 100 ? fmt0.format(km) : fmt1.format(km)} km`;
}

const point = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
const target = (t: LatLng | string) => (typeof t === 'string' ? encodeURIComponent(t) : point(t));

export const mapsSearchUrl = (t: LatLng | string) => `https://www.google.com/maps/search/?api=1&query=${target(t)}`;
/** Google memakai lokasi pengguna sebagai titik awal. */
export const mapsDirectionsUrl = (t: LatLng | string) => `https://www.google.com/maps/dir/?api=1&destination=${target(t)}`;

/** Cadangan untuk kos yang belum bertitik: cari lewat teks alamat. */
export function addressQuery(l: { name: string; address: string; district: string | null; city: string | null }): string {
  return [l.name, l.address, l.district, l.city].filter((v): v is string => !!v && v.trim() !== '').join(', ');
}

/** Wilayah Indonesia (sama dengan validasi server). */
export const isInIndonesia = (p: LatLng) => p.lat >= -11 && p.lat <= 6 && p.lng >= 95 && p.lng <= 141;

const validLatLng = (v: unknown): v is LatLng =>
  typeof v === 'object' && v !== null &&
  typeof (v as LatLng).lat === 'number' && typeof (v as LatLng).lng === 'number' &&
  Math.abs((v as LatLng).lat) <= 90 && Math.abs((v as LatLng).lng) <= 180;

/** Posisi tersimpan di sessionStorage; isi rusak/asing dianggap tidak ada. */
export function parseStoredLocation(raw: string | null): LatLng | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return validLatLng(v) ? { lat: v.lat, lng: v.lng } : null;
  } catch {
    return null;
  }
}
