import { z } from 'zod';

export const IdParam = z.string().regex(/^[0-9]{1,10}$/);

const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD.').refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Tanggal tidak valid.');

export const BookingBody = z.object({
  roomId: IdParam,
  startDate: DateOnly,
  months: z.number().int().min(1, 'Durasi minimal 1 bulan.').max(36, 'Durasi maksimal 36 bulan.'),
  note: z.string().trim().max(500).transform((v) => (v === '' ? null : v)).nullable().optional(),
}).strict();

export const CancelBody = z.object({
  reason: z.string().trim().max(500).transform((v) => (v === '' ? null : v)).nullable().optional(),
}).strict();

export const RejectBody = z.object({
  reason: z.string().trim().min(5, 'Tuliskan alasan penolakan minimal 5 karakter.').max(500),
}).strict();

export const OwnerStatusFilter = z
  .enum(['open', 'Pending', 'AwaitingPayment', 'Confirmed', 'Active', 'Completed', 'Rejected', 'Cancelled', 'Expired'])
  .optional();
