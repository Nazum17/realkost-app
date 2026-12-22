import { z } from 'zod';

export const IdParam = z.string().regex(/^[0-9]{1,10}$/);
const FacilityIds = z.array(IdParam).max(30).transform((ids) => [...new Set(ids)]);

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} maksimal ${max} karakter.`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

/** Titik pintu masuk kos; wajib di wilayah Indonesia (mencegah lintang/bujur tertukar). */
const IN_INDONESIA = 'Titik lokasi harus berada di wilayah Indonesia.';
const Location = z
  .object({
    lat: z.number().min(-11, IN_INDONESIA).max(6, IN_INDONESIA),
    lng: z.number().min(95, IN_INDONESIA).max(141, IN_INDONESIA),
  })
  .strict();

/** Isi listing yang dikelola pemilik. Status TIDAK bisa dikirim lewat sini. */
const ListingFields = z.object({
    name: z.string().trim().min(3, 'Nama kos minimal 3 karakter.').max(100),
    address: z.string().trim().min(5, 'Alamat minimal 5 karakter.').max(200),
    city: z.string().trim().min(2, 'Isi kota.').max(100),
    district: z.string().trim().min(2, 'Isi kecamatan.').max(100),
    type: z.enum(['Putra', 'Putri', 'Campur'], { error: 'Pilih tipe kos.' }),
    description: optionalText(5000, 'Deskripsi'),
    rules: optionalText(3000, 'Aturan kos'),
    extraInfo: optionalText(3000, 'Informasi tambahan'),
    deposit: z.number({ error: 'Isi deposit dalam rupiah.' }).int('Deposit tanpa desimal.').min(0, 'Deposit tidak boleh negatif.').max(100_000_000).optional(),
    facilityIds: FacilityIds,
    location: Location.nullable().optional(),
  });

export const ListingBody = ListingFields.extend({ facilityIds: FacilityIds.default([]) }).strict();
/** PATCH: field yang tidak dikirim tidak diubah (tanpa default). */
export const ListingPatch = ListingFields.partial().strict();

export type ListingInput = z.infer<typeof ListingBody>;
export type ListingPatchInput = z.infer<typeof ListingPatch>;

const RoomFields = z.object({
  number: z.string().trim().min(1, 'Isi nomor kamar.').max(20),
  type: z.string().trim().max(40, 'Tipe kamar maksimal 40 karakter.')
    .refine((v) => v === '' || v.length >= 2, 'Tipe kamar minimal 2 karakter.')
    .transform((v) => (v === '' ? null : v)).nullable().optional(),
  floor: z.number().int().min(-5).max(100).nullable().optional(),
  size: optionalText(20, 'Ukuran kamar'),
  maxOccupancy: z.number().int().min(1, 'Kapasitas minimal 1 orang.').max(10),
  monthlyPrice: z.number().int('Harga dalam Rupiah bulat.').min(50_000, 'Harga minimal Rp50.000.').max(100_000_000),
  minRentMonths: z.number().int().min(1).max(24),
  status: z.enum(['Available', 'Occupied', 'Unavailable']),
  notes: optionalText(1000, 'Catatan kamar'),
  facilityIds: FacilityIds,
});

export const RoomBody = RoomFields.extend({
  minRentMonths: RoomFields.shape.minRentMonths.default(1),
  status: RoomFields.shape.status.default('Available'),
  facilityIds: FacilityIds.default([]),
}).strict();
export const RoomPatch = RoomFields.partial().strict();
export type RoomInput = z.infer<typeof RoomBody>;
export type RoomPatchInput = z.infer<typeof RoomPatch>;

export const PhotoOrderBody = z
  .object({ photoIds: z.array(z.number().int().positive()).min(1).max(20) })
  .strict();

export const PhotoPatchBody = z.object({ roomId: IdParam.nullable() }).strict();

export const ArchiveBody = z.object({ reason: optionalText(500, 'Alasan') }).strict();
