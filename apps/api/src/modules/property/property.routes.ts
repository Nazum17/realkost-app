/**
 * /api/v1/owner/listings — Property & Room Management untuk Owner.
 * owner_id SELALU dari sesi; listing orang lain dibalas 404.
 */
import { Router, type Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { ACCEPTED_MIME, MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES } from '../../lib/uploads.js';
import { currentAccount, requireAccount } from '../../middleware/auth.js';
import * as photos from './photos.service.js';
import { facilityCatalog } from './property.repository.js';
import * as archive from './archive.service.js';
import { ArchiveBody, IdParam, ListingBody, ListingPatch, PhotoOrderBody, PhotoPatchBody, RoomBody, RoomPatch } from './property.schema.js';
import * as listings from './property.service.js';
import * as rooms from './rooms.service.js';
import { AppError } from '../../lib/errors.js';

export const propertyRouter = Router();
propertyRouter.use(requireAccount('owner'));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_UPLOAD_FILES, fields: 0, parts: MAX_UPLOAD_FILES },
  fileFilter: (_req, file, cb) => {
    // MIME dari klien hanya saringan awal; isi file tetap diperiksa & di-encode ulang oleh sharp.
    if (ACCEPTED_MIME.has(file.mimetype)) cb(null, true);
    else cb(new AppError(400, 'UPLOAD_INVALID', 'Format foto tidak didukung. Gunakan JPG, PNG, WebP, atau AVIF.'));
  },
});

const listingId = (req: Request) => {
  const id = IdParam.safeParse(req.params.id);
  if (!id.success) throw notFound('Kos');
  return id.data;
};
const roomId = (req: Request) => {
  const id = IdParam.safeParse(req.params.roomId);
  if (!id.success) throw notFound('Kamar');
  return id.data;
};
const photoId = (req: Request) => {
  const id = z.coerce.number().int().positive().max(2_147_483_647).safeParse(req.params.photoId);
  if (!id.success) throw notFound('Foto');
  return id.data;
};

propertyRouter.get('/facilities', async (_req, res) => {
  const rows = await facilityCatalog();
  res.json({ facilities: rows.map((f) => ({ id: f.facility_id, name: f.facility_name, type: f.facility_type })) });
});

propertyRouter.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ listings: await listings.listMine(currentAccount(req)) });
});

propertyRouter.post('/', async (req, res) => {
  const me = currentAccount(req);
  const id = await listings.createListing(me, ListingBody.parse(req.body));
  res.status(201).json({ listing: await listings.getMine(me, id) });
});

propertyRouter.get('/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ listing: await listings.getMine(currentAccount(req), listingId(req)) });
});

propertyRouter.patch('/:id', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await listings.updateListing(me, id, ListingPatch.parse(req.body));
  res.json({ listing: await listings.getMine(me, id) });
});

propertyRouter.post('/:id/submit', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await listings.submitListing(me, id);
  res.json({ listing: await listings.getMine(me, id) });
});

propertyRouter.post('/:id/withdraw', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await listings.withdrawListing(me, id);
  res.json({ listing: await listings.getMine(me, id) });
});

propertyRouter.get('/:id/archive-impact', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ impact: await archive.archiveImpact(currentAccount(req), listingId(req)) });
});

propertyRouter.post('/:id/archive', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  const result = await archive.archiveListing(me, id, ArchiveBody.parse(req.body ?? {}).reason ?? null);
  res.json({ ...result, listing: await listings.getMine(me, id) });
});

propertyRouter.post('/:id/restore', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await archive.restoreListing(me, id);
  res.json({ listing: await listings.getMine(me, id) });
});

propertyRouter.delete('/:id', async (req, res) => {
  await listings.deleteListing(currentAccount(req), listingId(req));
  res.status(204).end();
});

// ---------------------------------------------------------------- foto

propertyRouter.post('/:id/photos', upload.array('photos', MAX_UPLOAD_FILES), async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  const ids = await photos.addPhotos(me, id, files.map((f) => f.buffer));
  res.status(201).json({ added: ids, listing: await listings.getMine(me, id) });
});

propertyRouter.put('/:id/photos/order', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await photos.reorderPhotos(me, id, PhotoOrderBody.parse(req.body).photoIds);
  res.json({ listing: await listings.getMine(me, id) });
});

propertyRouter.patch('/:id/photos/:photoId', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await photos.setPhotoRoom(me, id, photoId(req), PhotoPatchBody.parse(req.body).roomId);
  res.json({ listing: await listings.getMine(me, id) });
});

propertyRouter.delete('/:id/photos/:photoId', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await photos.deletePhoto(me, id, photoId(req));
  res.json({ listing: await listings.getMine(me, id) });
});

// ---------------------------------------------------------------- kamar

propertyRouter.post('/:id/rooms', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  const created = await rooms.createRoom(me, id, RoomBody.parse(req.body));
  res.status(201).json({ roomId: created, listing: await listings.getMine(me, id) });
});

propertyRouter.patch('/:id/rooms/:roomId', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await rooms.updateRoom(me, id, roomId(req), RoomPatch.parse(req.body));
  res.json({ listing: await listings.getMine(me, id) });
});

propertyRouter.delete('/:id/rooms/:roomId', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  await rooms.deleteRoom(me, id, roomId(req));
  res.json({ listing: await listings.getMine(me, id) });
});
