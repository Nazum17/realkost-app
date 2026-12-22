/**
 * Lokasi penyewa, hanya dengan izin sadar:
 *  1. ask()     → dialog penjelasan RealKost (status 'consent'), browser BELUM bertanya;
 *  2. confirm() → baru memanggil navigator.geolocation (jendela izin browser).
 * Posisi dibulatkan ± 100 m dan hanya disimpan di sessionStorage (hilang saat tab ditutup).
 */
import { useSyncExternalStore } from 'react';
import { parseStoredLocation, roundCoord, type LatLng } from './geo';

export type LocationStatus = 'idle' | 'consent' | 'locating' | 'ready' | 'denied' | 'error' | 'unsupported';
interface State {
  status: LocationStatus;
  position: LatLng | null;
}

const KEY = 'realkost.myLocation';
const listeners = new Set<() => void>();
let state: State | null = null;

const supported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator && window.isSecureContext;

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function current(): State {
  if (!state) {
    const position = parseStoredLocation(storage()?.getItem(KEY) ?? null);
    state = !supported() ? { status: 'unsupported', position: null } : { status: position ? 'ready' : 'idle', position };
  }
  return state;
}

function set(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const SERVER: State = { status: 'unsupported', position: null };

export const myLocation = {
  ask() {
    const s = current();
    if (s.status !== 'unsupported') set({ ...s, status: 'consent' });
  },
  /** Menutup dialog penjelasan (hanya berlaku saat dialog terbuka). */
  dismiss() {
    const s = current();
    if (s.status !== 'consent') return;
    set({ ...s, status: s.position ? 'ready' : 'idle' });
  },
  confirm() {
    const s = current();
    if (s.status === 'unsupported') return;
    set({ ...s, status: 'locating' });
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const position = { lat: roundCoord(p.coords.latitude), lng: roundCoord(p.coords.longitude) };
        storage()?.setItem(KEY, JSON.stringify(position));
        set({ status: 'ready', position });
      },
      (err) => set({ status: err.code === err.PERMISSION_DENIED ? 'denied' : 'error', position: current().position }),
      { timeout: 10_000, maximumAge: 300_000, enableHighAccuracy: false },
    );
  },
  forget() {
    storage()?.removeItem(KEY);
    set({ status: current().status === 'unsupported' ? 'unsupported' : 'idle', position: null });
  },
};

export function useMyLocation() {
  const s = useSyncExternalStore(subscribe, current, () => SERVER);
  return { ...s, ...myLocation };
}
