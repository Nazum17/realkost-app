/**
 * Foto listing: pemrosesan (sharp) + penyimpanan lewat driver yang dipilih env STORAGE_DRIVER.
 *
 *  - local      : disk (apps/api/var/uploads, di-.gitignore), disajikan Express di /uploads. Dev & tes.
 *  - cloudinary : Cloudinary (signed upload API). Untuk hosting gratis yang disknya tidak persisten.
 *
 * Keamanan (berlaku untuk kedua driver, karena pemrosesan terjadi sebelum penyimpanan):
 *  - File tidak pernah disimpan apa adanya. Setiap foto didekode dan di-encode ulang oleh sharp
 *    ke WebP, sehingga file polyglot/skrip yang menyamar sebagai gambar tidak ikut tersimpan.
 *  - Metadata (EXIF, lokasi GPS kamera) dibuang. Orientasi diterapkan lebih dulu.
 *  - Nama file = UUID acak, bukan nama dari klien (tidak ada path traversal).
 *  - Batas piksel input mencegah "decompression bomb".
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp, { type Metadata } from 'sharp';
import { env, isProduction } from '../config/env.js';
import { AppError, badRequest } from './errors.js';

// Instance gratis (±512 MB RAM): satu thread libvips & tanpa cache agar puncak memori rendah.
if (isProduction) {
  sharp.concurrency(1);
  sharp.cache(false);
}

export const UPLOAD_ROOT = env.UPLOAD_DIR
  ? path.resolve(env.UPLOAD_DIR)
  : fileURLToPath(new URL('../../var/uploads/', import.meta.url));

export const PUBLIC_PREFIX = '/uploads/';
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'avif']);
export const ACCEPTED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
export const MAX_UPLOAD_MB = env.UPLOAD_MAX_MB;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const MAX_UPLOAD_FILES = env.UPLOAD_MAX_FILES;
const MAX_INPUT_PIXELS = 50_000_000;

export interface StoredPhoto {
  storageKey: string;
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
}

/** Penyimpanan objek untuk dua berkas WebP per foto (utama + thumbnail). */
export interface PhotoStorage {
  readonly name: 'local' | 'cloudinary';
  put(key: string, main: Buffer, thumb: Buffer): Promise<{ url: string; thumbUrl: string }>;
  remove(key: string): Promise<void>;
}

export class LocalPhotoStorage implements PhotoStorage {
  readonly name = 'local' as const;
  constructor(private readonly root: string) {}

  async put(key: string, main: Buffer, thumb: Buffer) {
    await mkdir(path.dirname(path.join(this.root, key)), { recursive: true });
    await Promise.all([
      writeFile(path.join(this.root, `${key}.webp`), main, { flag: 'wx' }),
      writeFile(path.join(this.root, `${key}_t.webp`), thumb, { flag: 'wx' }),
    ]);
    return { url: `${PUBLIC_PREFIX}${key}.webp`, thumbUrl: `${PUBLIC_PREFIX}${key}_t.webp` };
  }

  async remove(key: string) {
    await Promise.all(
      [`${key}.webp`, `${key}_t.webp`].map((f) =>
        unlink(path.join(this.root, f)).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') throw err;
        }),
      ),
    );
  }
}

/** Tanda tangan Cloudinary: SHA-1 dari parameter terurut "k=v&k=v" + api secret (tanpa file/api_key). */
export function cloudinarySignature(params: Record<string, string>, apiSecret: string): string {
  const base = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1').update(base + apiSecret).digest('hex');
}

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

/**
 * Cloudinary lewat REST API resmi (tanpa SDK tambahan). Rahasia API tidak pernah dikirim — hanya tanda tangan.
 * Foto disimpan dengan public_id = <folder>/<storageKey>[_t]; URL https yang dikembalikan disimpan di database.
 */
export class CloudinaryPhotoStorage implements PhotoStorage {
  readonly name = 'cloudinary' as const;
  constructor(
    private readonly cfg: CloudinaryConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private endpoint(action: 'upload' | 'destroy') {
    return `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cfg.cloudName)}/image/${action}`;
  }

  private signed(params: Record<string, string>) {
    const all = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
    return { ...all, api_key: this.cfg.apiKey, signature: cloudinarySignature(all, this.cfg.apiSecret) };
  }

  private async uploadOne(publicId: string, data: Buffer): Promise<string> {
    const form = new FormData();
    for (const [k, v] of Object.entries(this.signed({ public_id: publicId, overwrite: 'false' }))) form.append(k, v);
    form.append('file', new Blob([new Uint8Array(data)], { type: 'image/webp' }), 'photo.webp');
    const res = await this.fetchImpl(this.endpoint('upload'), { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) });
    const body = (await res.json().catch(() => ({}))) as { secure_url?: string };
    if (!res.ok || typeof body.secure_url !== 'string' || !body.secure_url.startsWith('https://')) {
      throw new Error(`Cloudinary upload gagal (HTTP ${res.status})`);
    }
    return body.secure_url;
  }

  private async destroyOne(publicId: string): Promise<void> {
    const form = new FormData();
    for (const [k, v] of Object.entries(this.signed({ public_id: publicId, invalidate: 'true' }))) form.append(k, v);
    const res = await this.fetchImpl(this.endpoint('destroy'), { method: 'POST', body: form, signal: AbortSignal.timeout(15_000) });
    // "not found" dianggap sudah terhapus (idempoten, sama dengan driver lokal).
    if (!res.ok) throw new Error(`Cloudinary destroy gagal (HTTP ${res.status})`);
  }

  async put(key: string, main: Buffer, thumb: Buffer) {
    const id = `${this.cfg.folder}/${key}`;
    const url = await this.uploadOne(id, main);
    try {
      const thumbUrl = await this.uploadOne(`${id}_t`, thumb);
      return { url, thumbUrl };
    } catch (err) {
      await this.destroyOne(id).catch(() => undefined);
      throw err;
    }
  }

  async remove(key: string) {
    const id = `${this.cfg.folder}/${key}`;
    await Promise.all([this.destroyOne(id), this.destroyOne(`${id}_t`)]);
  }
}

function createStorage(): PhotoStorage {
  if (env.STORAGE_DRIVER === 'cloudinary') {
    // env.ts sudah memastikan ketiga kredensial ada.
    return new CloudinaryPhotoStorage({
      cloudName: env.CLOUDINARY_CLOUD_NAME!,
      apiKey: env.CLOUDINARY_API_KEY!,
      apiSecret: env.CLOUDINARY_API_SECRET!,
      folder: env.CLOUDINARY_FOLDER,
    });
  }
  return new LocalPhotoStorage(UPLOAD_ROOT);
}

export const photoStorage: PhotoStorage = createStorage();

/** Mengubah satu file unggahan menjadi foto utama (maks 1600 px) + thumbnail 4:3 (480×360). */
export async function storeListingPhoto(listingId: string, input: Buffer): Promise<StoredPhoto> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    throw badRequest('File bukan gambar yang bisa dibaca. Gunakan JPG, PNG, WebP, atau AVIF.');
  }
  if (!meta.format || !ACCEPTED_FORMATS.has(meta.format)) {
    throw badRequest('Format foto tidak didukung. Gunakan JPG, PNG, WebP, atau AVIF.');
  }
  if ((meta.width ?? 0) < 400 || (meta.height ?? 0) < 300) {
    throw badRequest('Foto terlalu kecil. Minimal 400 × 300 piksel supaya tetap jelas.');
  }

  const base = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).rotate();
  // Berurutan (bukan paralel) supaya puncak memori lebih rendah di instance kecil.
  const main = await base.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80, effort: 4 }).toBuffer({ resolveWithObject: true });
  const thumb = await base.clone().resize({ width: 480, height: 360, fit: 'cover', position: 'attention' })
    .webp({ quality: 72, effort: 4 }).toBuffer();

  const key = `listings/${listingId}/${randomUUID()}`;
  const { url, thumbUrl } = await photoStorage.put(key, main.data, thumb);

  return { storageKey: key, url, thumbUrl, width: main.info.width, height: main.info.height };
}

const KEY_PATTERN = /^listings\/[0-9]{1,10}\/[0-9a-f-]{36}$/;

/** Menghapus file foto. File yang sudah tidak ada diabaikan. Key di luar pola ditolak. */
export async function removeStoredPhoto(storageKey: string | null): Promise<void> {
  if (!storageKey || !KEY_PATTERN.test(storageKey)) return;
  await photoStorage.remove(storageKey);
}

/** Foto profil penyewa: batas sendiri yang lebih kecil dari foto kos. */
export const AVATAR_MAX_MB = 2;
export const AVATAR_MAX_BYTES = AVATAR_MAX_MB * 1024 * 1024;
const AVATAR_MIN_PX = 120;
const AVATAR_KEY_PATTERN = /^avatars\/customer\/[0-9]{1,10}\/[0-9a-f-]{36}$/;

/** Memotong foto menjadi persegi 400 px (+ versi kecil 96 px) WebP dan menyimpannya lewat penyimpanan foto yang sama. */
export async function storeAvatar(customerId: string, input: Buffer): Promise<{ storageKey: string; url: string }> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    throw new AppError(400, 'UPLOAD_INVALID', 'File bukan gambar yang bisa dibaca. Gunakan JPG, PNG, WebP, atau AVIF.');
  }
  if (!meta.format || !ACCEPTED_FORMATS.has(meta.format)) {
    throw new AppError(400, 'UPLOAD_INVALID', 'Format foto tidak didukung. Gunakan JPG, PNG, WebP, atau AVIF.');
  }
  if ((meta.width ?? 0) < AVATAR_MIN_PX || (meta.height ?? 0) < AVATAR_MIN_PX) {
    throw new AppError(400, 'UPLOAD_INVALID', `Foto terlalu kecil. Minimal ${AVATAR_MIN_PX} × ${AVATAR_MIN_PX} piksel.`);
  }
  const base = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).rotate();
  const main = await base.clone().resize({ width: 400, height: 400, fit: 'cover', position: 'attention' })
    .webp({ quality: 80, effort: 4 }).toBuffer();
  const thumb = await base.clone().resize({ width: 96, height: 96, fit: 'cover', position: 'attention' })
    .webp({ quality: 72, effort: 4 }).toBuffer();
  const key = `avatars/customer/${customerId}/${randomUUID()}`;
  const { url } = await photoStorage.put(key, main, thumb);
  return { storageKey: key, url };
}

/** Menghapus file foto profil. Key di luar pola avatar ditolak diam-diam. */
export async function removeStoredAvatar(storageKey: string | null): Promise<void> {
  if (!storageKey || !AVATAR_KEY_PATTERN.test(storageKey)) return;
  await photoStorage.remove(storageKey);
}
