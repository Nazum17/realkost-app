/** Daftar kos yang dibandingkan (maks. 3), disimpan di perangkat tanpa login. */
import { useSyncExternalStore } from 'react';

export const COMPARE_MAX = 3;
const KEY = 'realkost.compare';
const ID = /^[A-Za-z0-9_-]{1,10}$/;

export function parseCompareIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const ids = v.filter((x): x is string => typeof x === 'string' && ID.test(x));
    return [...new Set(ids)].slice(0, COMPARE_MAX);
  } catch {
    return [];
  }
}

export function addCompareId(ids: string[], id: string): { ids: string[]; full: boolean } {
  if (ids.includes(id)) return { ids, full: false };
  if (ids.length >= COMPARE_MAX) return { ids, full: true };
  return { ids: [...ids, id], full: false };
}

export const removeCompareId = (ids: string[], id: string) => ids.filter((x) => x !== id);

/**
 * Kolom dengan nilai terbaik (min: harga/jarak, max: rating). Kosong bila pembanding
 * kurang dari 2 atau semua nilai sama, supaya tanda "terbaik" tidak menyesatkan.
 */
export function bestIndexes(values: (number | null)[], dir: 'min' | 'max'): Set<number> {
  const present = values.filter((v): v is number => v != null);
  if (present.length < 2) return new Set();
  const best = dir === 'min' ? Math.min(...present) : Math.max(...present);
  if (present.every((v) => v === best)) return new Set();
  return new Set(values.flatMap((v, i) => (v === best ? [i] : [])));
}

/** Gabungan fasilitas umum dan kamar semua kos, unik dan urut abjad. */
export function facilityUnion(items: { houseFacilities: string[]; roomFacilities: string[] }[]): string[] {
  const all = new Set(items.flatMap((i) => [...i.houseFacilities, ...i.roomFacilities]));
  return [...all].sort((a, b) => a.localeCompare(b, 'id'));
}

// --- Store di atas localStorage (sinkron antar-komponen dan antar-tab) ---
const listeners = new Set<() => void>();
let cache: { raw: string | null; ids: string[] } = { raw: null, ids: [] };

function read(): string[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    /* penyimpanan diblokir: anggap kosong */
  }
  if (raw !== cache.raw) cache = { raw, ids: parseCompareIds(raw) };
  return cache.ids;
}

function write(ids: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    /* abaikan */
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === KEY && l();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
}

export function useCompare() {
  const ids = useSyncExternalStore(subscribe, read, () => []);
  return {
    ids,
    has: (id: string) => ids.includes(id),
    /** false bila daftar sudah penuh. */
    add: (id: string) => {
      const r = addCompareId(read(), id);
      if (!r.full) write(r.ids);
      return !r.full;
    },
    remove: (id: string) => write(removeCompareId(read(), id)),
    clear: () => write([]),
  };
}
