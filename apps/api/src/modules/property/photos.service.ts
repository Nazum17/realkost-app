/** Foto listing: unggah (diproses sharp), urutkan, tautkan ke kamar, hapus. */
import { actorOf, withActor } from '../../db/actor.js';
import { AppError, notFound } from '../../lib/errors.js';
import { removeStoredPhoto, storeListingPhoto, type StoredPhoto } from '../../lib/uploads.js';
import type { Account } from '../auth/accounts.repository.js';
import * as repo from './property.repository.js';

const MAX_PHOTOS = 20;

export async function addPhotos(owner: Account, listingId: string, files: Buffer[]) {
  if (!files.length) throw new AppError(400, 'UPLOAD_INVALID', 'Pilih minimal satu foto.');

  // Cek kepemilikan & kuota lebih dulu supaya file tidak diproses percuma.
  const house = await repo.findOwnerListing(owner.id, listingId);
  if (!house) throw notFound('Kos');
  if (house.listing_status === 'suspended') {
    throw new AppError(409, 'LISTING_SUSPENDED', 'Listing yang ditangguhkan tidak bisa diubah.');
  }
  const existing = (await repo.findListingPhotos(listingId)).length;
  if (existing + files.length > MAX_PHOTOS) {
    throw new AppError(409, 'PHOTO_LIMIT', `Maksimal ${MAX_PHOTOS} foto per kos. Sisa kuota: ${Math.max(0, MAX_PHOTOS - existing)}.`);
  }

  // Proses gambar di luar transaksi (berat CPU); file dihapus lagi bila penyimpanan ke DB gagal.
  const stored: StoredPhoto[] = [];
  try {
    for (const buf of files) stored.push(await storeListingPhoto(listingId, buf));
    return await withActor(actorOf(owner), async (trx) => {
      await repo.lockOwnedListing(trx, owner.id, listingId);
      const { max } = await trx.selectFrom('roomphoto')
        .select((eb) => eb.fn.max('sort_order').as('max'))
        .where('b_house_id', '=', listingId).where('deleted_at', 'is', null)
        .executeTakeFirstOrThrow();
      let order = max === null ? 0 : Number(max) + 1;
      const ids: number[] = [];
      for (const p of stored) {
        // Trigger: maks 20 foto & listing tayang otomatis kembali ke verifikasi.
        const row = await trx.insertInto('roomphoto').values({
          b_house_id: listingId,
          room_id: null,
          photo_url: p.url,
          thumb_url: p.thumbUrl,
          storage_key: p.storageKey,
          width: p.width,
          height: p.height,
          sort_order: Math.min(order++, 99),
        }).returning('photo_id').executeTakeFirstOrThrow();
        ids.push(row.photo_id);
      }
      return ids;
    });
  } catch (err) {
    await Promise.all(stored.map((p) => removeStoredPhoto(p.storageKey).catch(() => undefined)));
    throw err;
  }
}

export async function reorderPhotos(owner: Account, listingId: string, photoIds: number[]) {
  await withActor(actorOf(owner), async (trx) => {
    await repo.lockOwnedListing(trx, owner.id, listingId);
    const photos = await repo.findListingPhotos(listingId, trx);
    const current = new Set(photos.map((p) => p.photo_id));
    if (photoIds.length !== current.size || new Set(photoIds).size !== photoIds.length || !photoIds.every((id) => current.has(id))) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Urutan foto harus berisi semua foto kos ini tepat satu kali.');
    }
    for (const [index, id] of photoIds.entries()) {
      await trx.updateTable('roomphoto').set({ sort_order: index }).where('photo_id', '=', id).where('b_house_id', '=', listingId).execute();
    }
  });
}

export async function setPhotoRoom(owner: Account, listingId: string, photoId: number, roomId: string | null) {
  await withActor(actorOf(owner), async (trx) => {
    await repo.lockOwnedListing(trx, owner.id, listingId);
    if (roomId) {
      const room = await trx.selectFrom('room').select('room_id')
        .where('room_id', '=', roomId).where('b_house_id', '=', listingId).where('deleted_at', 'is', null).executeTakeFirst();
      if (!room) throw notFound('Kamar');
    }
    const res = await trx.updateTable('roomphoto').set({ room_id: roomId })
      .where('photo_id', '=', photoId).where('b_house_id', '=', listingId).where('deleted_at', 'is', null).executeTakeFirst();
    if (!res.numUpdatedRows) throw notFound('Foto');
  });
}

export async function deletePhoto(owner: Account, listingId: string, photoId: number) {
  const storageKey = await withActor(actorOf(owner), async (trx) => {
    const house = await repo.lockOwnedListing(trx, owner.id, listingId);
    const photos = await repo.findListingPhotos(listingId, trx);
    const photo = photos.find((p) => p.photo_id === photoId);
    if (!photo) throw notFound('Foto');
    if (house.listing_status !== 'draft' && house.listing_status !== 'rejected' && photos.length <= 1) {
      throw new AppError(409, 'LAST_PHOTO', 'Listing yang sudah dikirim harus punya minimal satu foto. Unggah foto pengganti dulu.');
    }
    await trx.deleteFrom('roomphoto').where('photo_id', '=', photoId).execute();
    return photo.storage_key;
  });
  // File dihapus setelah transaksi berhasil (data lama dari dump tidak punya file lokal).
  await removeStoredPhoto(storageKey);
}
