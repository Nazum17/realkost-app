import { describe, expect, it } from 'vitest';
import { creditParts } from './photo-credit';

describe('creditParts', () => {
  it('memisahkan pembuat/sumber dan lisensi CC, dengan tautan lisensi resmi', () => {
    expect(creditParts('Foto: Humboldt / Wikimedia Commons, CC BY-SA 4.0')).toEqual({
      by: 'Foto: Humboldt / Wikimedia Commons',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    });
    expect(creditParts('Foto: Simon_sees / Flickr, CC BY 2.0').licenseUrl).toBe('https://creativecommons.org/licenses/by/2.0/');
  });

  it('Unsplash License menaut ke halaman lisensi Unsplash', () => {
    expect(creditParts('Foto: Ana / Unsplash, Unsplash License').licenseUrl).toBe('https://unsplash.com/license');
  });

  it('kredit tanpa lisensi yang dikenal tetap utuh, tanpa tautan lisensi', () => {
    expect(creditParts('Foto milik pemilik')).toEqual({ by: 'Foto milik pemilik', license: null, licenseUrl: null });
  });
});
