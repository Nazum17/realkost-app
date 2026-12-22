import { z } from 'zod';

const csv = z
  .string()
  .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
  .pipe(z.array(z.string().regex(/^[A-Za-z0-9_-]{1,10}$/)).max(10));

/** Query string pencarian. Semua opsional; nilai di luar batas ditolak (400). */
export const ListingQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  city: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  type: z.enum(['Putra', 'Putri', 'Campur']).optional(),
  minPrice: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  maxPrice: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  minRating: z.coerce.number().min(1).max(5).optional(),
  available: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  facilities: csv.optional(),
  /** Lama sewa yang diinginkan (bulan): hanya kamar dengan minimal sewa ≤ nilai ini. */
  months: z.coerce.number().int().min(1).max(36).optional(),
  sort: z.enum(['price_asc', 'price_desc', 'rating_desc', 'newest', 'distance']).default('price_asc'),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(12),
});

export type ListingQuery = z.infer<typeof ListingQuerySchema>;

export const ListingIdSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,10}$/, 'ID kos tidak valid'),
});

export type LatLng = { lat: number; lng: number };

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Posisi penyewa dari header X-RealKost-Near ('lat,lng'). Sengaja BUKAN query string:
 * URL dicatat log server/Vercel/Cloudflare, header tidak (dan di-redact di pino).
 * Dibulatkan ke 3 desimal (± 100 m). Tidak ada header → undefined; format salah → ZodError (400).
 */
const NearSchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/, 'Format lokasi tidak valid.')
  .transform((v) => v.split(',').map(Number) as [number, number])
  .pipe(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]))
  .transform(([lat, lng]): LatLng => ({ lat: round3(lat), lng: round3(lng) }));

export function parseNear(header: string | undefined): LatLng | undefined {
  return header === undefined ? undefined : NearSchema.parse(header);
}

/** GET /listings/compare?ids=a,b,c — 1 sampai 3 id kos, tanpa duplikat. */
export const CompareQuerySchema = z.object({
  ids: z
    .string()
    .transform((v) => [...new Set(v.split(',').map((s) => s.trim()).filter(Boolean))])
    .pipe(z.array(z.string().regex(/^[A-Za-z0-9_-]{1,10}$/, 'ID kos tidak valid')).min(1, 'Pilih minimal 1 kos.').max(3, 'Maksimal 3 kos.')),
});
