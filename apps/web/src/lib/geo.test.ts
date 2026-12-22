import { describe, expect, it } from 'vitest';
import {
  addressQuery,
  distanceKm,
  formatDistance,
  isInIndonesia,
  mapsDirectionsUrl,
  mapsSearchUrl,
  parseStoredLocation,
  roundCoord,
} from './geo';

describe('geo', () => {
  it('roundCoord membulatkan ke 3 desimal', () => {
    expect(roundCoord(-6.901234)).toBe(-6.901);
    expect(roundCoord(107.6005)).toBe(107.601);
  });

  it('distanceKm memakai haversine', () => {
    expect(distanceKm({ lat: -6.9, lng: 107.6 }, { lat: -6.95, lng: 107.65 })).toBeCloseTo(7.8, 1);
    expect(distanceKm({ lat: -6.9, lng: 107.6 }, { lat: -6.9, lng: 107.6 })).toBe(0);
  });

  it('formatDistance', () => {
    expect(formatDistance(0.04)).toBe('< 0,1 km');
    expect(formatDistance(1.234)).toBe('± 1,2 km');
    expect(formatDistance(1234.5)).toBe('± 1.235 km');
  });

  it('link Google Maps dengan koordinat', () => {
    expect(mapsDirectionsUrl({ lat: -6.8868, lng: 107.6135 })).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=-6.886800,107.613500',
    );
    expect(mapsSearchUrl({ lat: -6.8868, lng: 107.6135 })).toBe(
      'https://www.google.com/maps/search/?api=1&query=-6.886800,107.613500',
    );
  });

  it('link Google Maps dengan teks alamat di-encode', () => {
    expect(mapsSearchUrl('Kos A, Jl. B')).toBe('https://www.google.com/maps/search/?api=1&query=Kos%20A%2C%20Jl.%20B');
  });

  it('addressQuery melewati bagian kosong', () => {
    expect(addressQuery({ name: 'Kos A', address: 'Jl. B 1', district: null, city: 'Bandung' })).toBe('Kos A, Jl. B 1, Bandung');
  });

  it('parseStoredLocation menolak isi rusak', () => {
    expect(parseStoredLocation(null)).toBeNull();
    expect(parseStoredLocation('{bad')).toBeNull();
    expect(parseStoredLocation('{"lat":"x","lng":1}')).toBeNull();
    expect(parseStoredLocation('{"lat":95,"lng":1}')).toBeNull();
    expect(parseStoredLocation('{"lat":-6.9,"lng":107.6}')).toEqual({ lat: -6.9, lng: 107.6 });
  });

  it('isInIndonesia', () => {
    expect(isInIndonesia({ lat: 48.8, lng: 2.3 })).toBe(false);
    expect(isInIndonesia({ lat: -6.9, lng: 107.6 })).toBe(true);
  });
});
