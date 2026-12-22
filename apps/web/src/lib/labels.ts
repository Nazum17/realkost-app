/** Label status dalam bahasa pengguna. Satu sumber untuk semua halaman. */
import type { OccupancyState, RoomOccupancy, BookingStatus, ComplaintCategory, ComplaintPriority, ComplaintStatus, ListingStatus, PaymentStatus, ReportReason, RoomStatus } from './api';

export type Tone = 'neutral' | 'wait' | 'good' | 'bad' | 'info';

export const BOOKING_STATUS: Record<BookingStatus, { label: string; tone: Tone }> = {
  Pending: { label: 'Menunggu pemilik', tone: 'wait' },
  AwaitingPayment: { label: 'Menunggu pembayaran', tone: 'info' },
  Confirmed: { label: 'Terkonfirmasi', tone: 'good' },
  Active: { label: 'Sedang ditempati', tone: 'good' },
  Completed: { label: 'Selesai', tone: 'neutral' },
  Rejected: { label: 'Ditolak', tone: 'bad' },
  Cancelled: { label: 'Dibatalkan', tone: 'neutral' },
  Expired: { label: 'Kedaluwarsa', tone: 'neutral' },
};

export const LISTING_STATUS: Record<ListingStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draf', tone: 'neutral' },
  pending_review: { label: 'Menunggu verifikasi', tone: 'wait' },
  approved: { label: 'Tayang', tone: 'good' },
  rejected: { label: 'Perlu perbaikan', tone: 'bad' },
  suspended: { label: 'Ditangguhkan', tone: 'bad' },
};

export const PAYMENT_STATUS: Record<PaymentStatus, string> = {
  Unpaid: 'Belum dibayar',
  Paid: 'Lunas',
  Failed: 'Gagal',
  Expired: 'Kedaluwarsa',
  Cancelled: 'Dibatalkan',
  Refunded: 'Dikembalikan',
};

/** Label status pembayaran; pembayaran simulasi (mode demo) selalu ditandai agar tidak dikira uang sungguhan. */
export function paymentLabel(p: { status: PaymentStatus; provider?: string | null; simulated?: boolean }): string {
  const base = PAYMENT_STATUS[p.status];
  return p.simulated || p.provider === 'demo' ? `${base} (simulasi)` : base;
}

export const ROOM_STATUS: Record<RoomStatus, { label: string; tone: Tone }> = {
  Available: { label: 'Tersedia', tone: 'good' },
  Occupied: { label: 'Ditempati', tone: 'neutral' },
  Unavailable: { label: 'Perbaikan', tone: 'bad' },
};

/** Status hunian dari booking: Pending tidak dihitung terisi; diterima-belum-masuk dibedakan jelas. */
export const OCCUPANCY: Record<OccupancyState, { label: string; tone: Tone }> = {
  available: { label: 'Kosong', tone: 'good' },
  reserved: { label: 'Dipesan, belum masuk', tone: 'wait' },
  occupied: { label: 'Ditempati', tone: 'neutral' },
  maintenance: { label: 'Perbaikan', tone: 'bad' },
};

const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "12 Jan 2027 – 12 Jul 2027"; tanpa tanggal selesai → "sejak … (selesai belum ditentukan)". */
export function occupancyPeriod(o: Pick<RoomOccupancy, 'state' | 'start' | 'end'> | null | undefined): string | null {
  if (!o || !o.start) return o?.state === 'occupied' ? 'Ditandai terisi oleh pemilik (masih berjalan)' : null;
  if (o.state === 'reserved') return `Mulai ${shortDate(o.start)}${o.end ? ` s.d. ${shortDate(o.end)}` : ''}`;
  return o.end ? `${shortDate(o.start)} – ${shortDate(o.end)}` : `Sejak ${shortDate(o.start)} (selesai belum ditentukan)`;
}

export const REPORT_REASON: Record<ReportReason, string> = {
  spam: 'Spam atau promosi',
  offensive: 'Kasar atau menyinggung',
  false_info: 'Informasi palsu',
  private_data: 'Membuka data pribadi',
  other: 'Lainnya',
};

export const ACTOR: Record<string, string> = {
  customer: 'Penyewa',
  owner: 'Pemilik',
  admin: 'Admin',
  system: 'Sistem',
  unknown: 'Tidak diketahui',
};

export const COMPLAINT_STATUS: Record<ComplaintStatus, { label: string; tone: Tone }> = {
  Open: { label: 'Baru', tone: 'wait' },
  InProgress: { label: 'Diproses', tone: 'info' },
  Resolved: { label: 'Selesai, menunggu konfirmasi', tone: 'good' },
  Closed: { label: 'Ditutup', tone: 'neutral' },
};

export const COMPLAINT_CATEGORY: Record<ComplaintCategory, string> = {
  facility: 'Fasilitas rusak',
  cleanliness: 'Kebersihan',
  security: 'Keamanan',
  utility: 'Listrik & air',
  internet: 'Wi-Fi / internet',
  noise: 'Kebisingan',
  other: 'Lainnya',
};

export const COMPLAINT_PRIORITY: Record<ComplaintPriority, string> = {
  low: 'Tidak mendesak',
  normal: 'Biasa',
  high: 'Mendesak',
};
