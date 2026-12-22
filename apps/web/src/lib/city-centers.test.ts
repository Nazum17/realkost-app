import { describe, expect, it } from 'vitest';
import { cityCenter } from './city-centers';

describe('pusat kota untuk peta pemilik', () => {
  it('kota dikenal, tidak peka huruf dan awalan "Kota"', () => {
    expect(cityCenter('kota bandung').zoom).toBe(13);
    expect(cityCenter('BANDUNG')).toEqual(cityCenter('Bandung'));
    expect(cityCenter('Kabupaten Malang').zoom).toBe(13);
  });

  it('pusat Bandung berada di sekitar Bandung', () => {
    const { center } = cityCenter('Bandung');
    expect(center.lat).toBeCloseTo(-6.9, 0);
    expect(center.lng).toBeCloseTo(107.6, 0);
  });

  it('kota tak dikenal atau kosong memakai tengah Indonesia', () => {
    expect(cityCenter('Atlantis')).toEqual({ center: { lat: -2.5, lng: 118 }, zoom: 5 });
    expect(cityCenter('').zoom).toBe(5);
  });
});
