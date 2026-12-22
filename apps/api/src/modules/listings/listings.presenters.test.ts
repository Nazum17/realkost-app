import { describe, expect, it } from 'vitest';
import { shortName, usablePhotoUrl, whatsappLink } from './listings.presenters.js';

describe('usablePhotoUrl', () => {
  it('menolak domain contoh RFC 2606 dari data dummy', () => {
    expect(usablePhotoUrl('https://example.com/photos/suhat_a01.jpg')).toBeNull();
    expect(usablePhotoUrl('https://cdn.example.org/a.jpg')).toBeNull();
  });
  it('menolak protokol selain https dan URL rusak', () => {
    expect(usablePhotoUrl('http://images.test/a.jpg')).toBeNull();
    expect(usablePhotoUrl('javascript:alert(1)')).toBeNull();
    expect(usablePhotoUrl('bukan url')).toBeNull();
    expect(usablePhotoUrl(null)).toBeNull();
  });
  it('meneruskan URL https yang valid', () => {
    expect(usablePhotoUrl('https://images.pexels.com/photos/1/a.jpeg')).toBe('https://images.pexels.com/photos/1/a.jpeg');
  });
});

describe('shortName', () => {
  it('menyingkat nama untuk privasi penulis ulasan', () => {
    expect(shortName('Andi Pratama')).toBe('Andi P.');
    expect(shortName('Siti Nur Aminah')).toBe('Siti A.');
    expect(shortName('Budi')).toBe('Budi');
  });
});

describe('whatsappLink', () => {
  it('mengubah nomor lokal 08… ke format internasional 62…', () => {
    const link = whatsappLink('081234567801', 'Kos Griya Suhat');
    expect(link).toMatch(/^https:\/\/wa\.me\/6281234567801\?text=/);
    expect(decodeURIComponent(link!.split('text=')[1]!)).toContain('Kos Griya Suhat');
  });
  it('mengembalikan null untuk nomor kosong atau terlalu pendek', () => {
    expect(whatsappLink(null, 'X')).toBeNull();
    expect(whatsappLink('123', 'X')).toBeNull();
  });
});

describe('jakartaToday', async () => {
  const { jakartaToday } = await import('../booking/booking.service.js');
  it('memakai tanggal Asia/Jakarta, bukan UTC', () => {
    // 2026-12-12 20:30 UTC = 2026-12-13 03:30 WIB.
    expect(jakartaToday(new Date('2026-12-12T20:30:00Z'))).toBe('2026-12-13');
    expect(jakartaToday(new Date('2026-12-12T16:59:00Z'))).toBe('2026-12-12');
  });
});
