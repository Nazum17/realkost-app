/** Memecah kredit "Foto: Pembuat / Sumber, Lisensi" agar sumber dan lisensi bisa ditautkan. */
const CC = /^CC (BY(?:-SA)?) (2\.0|3\.0|4\.0)$/;

export function creditParts(credit: string): { by: string; license: string | null; licenseUrl: string | null } {
  const cut = credit.lastIndexOf(', ');
  const license = cut > 0 ? credit.slice(cut + 2).trim() : '';
  const cc = CC.exec(license);
  const licenseUrl = cc
    ? `https://creativecommons.org/licenses/${cc[1]!.toLowerCase()}/${cc[2]}/`
    : license === 'Unsplash License' ? 'https://unsplash.com/license' : null;
  return licenseUrl ? { by: credit.slice(0, cut), license, licenseUrl } : { by: credit, license: null, licenseUrl: null };
}
