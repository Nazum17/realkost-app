const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });

/** Rp1.500.000 */
export const formatRupiah = (n: number | null | undefined) => (n == null ? '–' : rupiah.format(n).replace(/\s/g, ''));

/** 1,5 jt */
export const formatJuta = (n: number) => `${(n / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 2 })} jt`;

/** 4,5 */
export const formatRating = (n: number | null) => (n == null ? null : n.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

/** 2 Desember 2026 */
export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

/** Harga ringkas untuk penanda peta: 950rb, 1,1jt. */
export function formatShortRupiah(n: number | null | undefined) {
  if (n == null) return '–';
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })}jt`;
  return `${Math.round(n / 1000)}rb`;
}
