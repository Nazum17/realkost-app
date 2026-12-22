import { describe, expect, it } from 'vitest';
import { parseTheme, THEME_KEY } from './theme';

describe('tema', () => {
  it('hanya "dark" yang memilih tema gelap; nilai lain atau kosong kembali ke terang', () => {
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme('light')).toBe('light');
    expect(parseTheme(null)).toBe('light');
    expect(parseTheme('DARK')).toBe('light');
    expect(parseTheme('<script>')).toBe('light');
  });

  it('kunci penyimpanan sama dengan yang dibaca public/theme-init.js', async () => {
    const { readFileSync } = await import('node:fs');
    const init = readFileSync(new URL('../../public/theme-init.js', import.meta.url), 'utf8');
    expect(init).toContain(`'${THEME_KEY}'`);
  });
});
