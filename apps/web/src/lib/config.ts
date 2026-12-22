import { useQuery } from '@tanstack/react-query';
import { api, type PublicConfig } from './api';

/** Nilai aman bila /meta/config belum termuat: batas default server & pembayaran mati. */
export const DEFAULT_CONFIG: PublicConfig = { uploads: { maxFiles: 4, maxMb: 5 }, payment: { mode: 'disabled' } };

export function usePublicConfig() {
  const q = useQuery({ queryKey: ['meta', 'config'], queryFn: api.config, staleTime: 10 * 60_000 });
  return { config: q.data ?? DEFAULT_CONFIG, loaded: q.isSuccess };
}
