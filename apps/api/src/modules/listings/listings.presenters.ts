/**
 * Aturan tampilan data publik:
 *  - URL foto di domain contoh (example.com/.org/.net, RFC 2606) tidak bisa dimuat → dikirim null,
 *    frontend menampilkan foto contoh yang diberi label jelas.
 *  - Nama penulis ulasan disingkat (nama depan + inisial) untuk privasi.
 *  - Nomor HP pemilik hanya dipakai untuk tautan WhatsApp (keputusan F2), tidak dikirim mentah.
 */
const LOCAL_UPLOAD = /^\/uploads\/listings\/[0-9]{1,10}\/[0-9a-f-]{36}(_t)?\.webp$/;

export function usablePhotoUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  // Foto unggahan pemilik yang disimpan RealKost sendiri (path relatif, sama origin).
  if (url.startsWith('/')) return LOCAL_UPLOAD.test(url) ? url : null;
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:') return null;
    if (/(^|\.)example\.(com|org|net)$/i.test(hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

/** Kolom numeric(9,6) dari pg (string) → titik { lat, lng }; null bila belum ditandai. */
export function toLocation(lat: string | number | null, lng: string | number | null): { lat: number; lng: number } | null {
  if (lat === null || lng === null) return null;
  return { lat: Number(lat), lng: Number(lng) };
}

export function shortName(fullName: string): string {
  const [first = '', ...rest] = fullName.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last.charAt(0).toUpperCase()}.` : first;
}

export function whatsappLink(phone: string | null | undefined, placeName: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 9) return null;
  const intl = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
  const text = encodeURIComponent(`Halo, saya melihat ${placeName} di RealKost dan ingin bertanya tentang kamar yang tersedia.`);
  return `https://wa.me/${intl}?text=${text}`;
}
