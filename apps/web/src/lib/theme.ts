/**
 * Tema terang/gelap. Pilihan disimpan di localStorage perangkat ini (bukan di akun), jadi tetap berlaku
 * di semua halaman, setelah keluar, dan saat masuk lagi. Bawaan: terang.
 * public/theme-init.js menerapkan pilihan ini sebelum React dimuat.
 */
import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';
export const THEME_KEY = 'realkost-theme';
const META_COLOR: Record<Theme, string> = { light: '#14213D', dark: '#0f1613' };

export function parseTheme(raw: string | null | undefined): Theme {
  return raw === 'dark' ? 'dark' : 'light';
}

function apply(theme: Theme) {
  const root = document.documentElement;
  if (theme === 'dark') root.setAttribute('data-theme', 'dark');
  else root.removeAttribute('data-theme');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META_COLOR[theme]);
}

const listeners = new Set<() => void>();
let current: Theme = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

export function setTheme(theme: Theme) {
  current = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* tetap berlaku untuk sesi ini */
  }
  apply(theme);
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Ganti tema di tab lain ikut diterapkan di tab ini.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== THEME_KEY) return;
    current = parseTheme(e.newValue);
    apply(current);
    listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, () => current, () => 'light' as Theme);
  return [theme, setTheme];
}
