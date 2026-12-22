/**
 * Foto CONTOH (Unsplash, lisensi bebas pakai) untuk kos yang fotonya di database masih URL dummy.
 * Selalu ditampilkan dengan label "Foto contoh" agar tidak dikira foto asli kos.
 * Dipilih berdasarkan ID kos supaya konsisten di setiap halaman.
 */
/** Foto contoh hanya di development (atau bila build diberi VITE_SAMPLE_PHOTOS=on). */
export const SAMPLE_PHOTOS = import.meta.env.VITE_SAMPLE_PHOTOS ? import.meta.env.VITE_SAMPLE_PHOTOS === 'on' : import.meta.env.DEV;

const base = 'https://images.unsplash.com/photo-';
const ids = [
  '1595526114035-0d45ed16cfbf', // kamar terang
  '1571508601891-ca5e7a713859', // kamar hangat dengan tanaman
  '1631049307264-da0ec9d70304', // kamar dengan headboard
  '1513694203232-719a280e022f', // ruang duduk minimalis
  '1617325247661-675ab4b64ae2', // kamar ranjang kayu
  '1540518614846-7eded433c457', // kamar tidur
];
const gallery = [
  '1502672260266-1c1ef2d93688', // ruang bersama
  '1484154218962-a197022b5858', // dapur
  '1586023492125-27b2c045efd7', // sudut baca
];

export function samplePhoto(seed: string, width = 800): string {
  const n = [...seed].reduce((s, c) => s + c.charCodeAt(0), 0);
  return `${base}${ids[n % ids.length]}?w=${width}&q=70&auto=format&fit=crop`;
}

export function sampleGallery(seed: string, width = 900): string[] {
  return [samplePhoto(seed, width * 2), ...gallery.map((id) => `${base}${id}?w=${width}&q=70&auto=format&fit=crop`)];
}
