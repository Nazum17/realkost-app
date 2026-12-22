/**
 * Review System.
 *  - Customer: tulis ulasan setelah masa sewa selesai (dicek trigger M07), laporkan ulasan.
 *  - Owner: lihat ulasan kos miliknya, balas sekali, laporkan ulasan di kosnya.
 * Isi ulasan tidak bisa diubah setelah dikirim (trigger). Satu booking satu ulasan (UNIQUE).
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { actorOf, withActor } from '../../db/actor.js';
import { db } from '../../db/database.js';
import { AppError, notFound } from '../../lib/errors.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import { currentAccount } from '../../middleware/auth.js';
import { shortName } from '../listings/listings.presenters.js';

const IdParam = z.string().regex(/^[0-9]{1,10}$/);
const reviewId = (req: Request) => {
  const id = IdParam.safeParse(req.params.id);
  if (!id.success) throw notFound('Ulasan');
  return id.data;
};

const ReviewBody = z.object({
  bookingId: IdParam,
  rating: z.number().int().min(1, 'Pilih rating 1–5.').max(5, 'Pilih rating 1–5.'),
  comment: z.string().trim().max(2000).transform((v) => (v === '' ? null : v)).nullable().optional(),
}).strict();

export const ReportBody = z.object({
  reason: z.enum(['spam', 'offensive', 'false_info', 'private_data', 'other'], { error: 'Pilih alasan laporan.' }),
  details: z.string().trim().max(1000).transform((v) => (v === '' ? null : v)).nullable().optional(),
}).strict().refine((v) => v.reason !== 'other' || (v.details?.length ?? 0) >= 10, {
  message: 'Jelaskan laporan minimal 10 karakter.', path: ['details'],
});

async function report(req: Request, reporterType: 'customer' | 'owner', scope: (id: string) => Promise<boolean>) {
  const me = currentAccount(req);
  const id = reviewId(req);
  const body = ReportBody.parse(req.body);
  if (!(await scope(id))) throw notFound('Ulasan');
  try {
    await withActor(actorOf(me), (trx) => trx.insertInto('review_report').values({
      review_id: id, reporter_type: reporterType, reporter_id: me.id, reason: body.reason, details: body.details ?? null,
    }).execute());
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, 'ALREADY_REPORTED', 'Kamu sudah melaporkan ulasan ini. Tim moderasi akan meninjaunya.');
    throw err;
  }
}

// ---------------------------------------------------------------- customer

export const customerReviewRouter = Router();

customerReviewRouter.post('/', async (req, res) => {
  const me = currentAccount(req);
  const body = ReviewBody.parse(req.body);
  try {
    const row = await withActor(actorOf(me), (trx) => trx.insertInto('customerreview').values({
      booking_id: body.bookingId, cust_id: me.id, rating: body.rating, comment: body.comment ?? null,
    }).returning(['review_id', 'b_house_id']).executeTakeFirstOrThrow());
    res.status(201).json({ review: { id: row.review_id, listingId: row.b_house_id, rating: body.rating, comment: body.comment ?? null } });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, 'ALREADY_REVIEWED', 'Booking ini sudah punya ulasan.');
    throw err;
  }
});

customerReviewRouter.post('/:id/report', async (req, res) => {
  // Customer bisa melaporkan ulasan yang tampil publik.
  await report(req, 'customer', async (id) => Boolean(await db.selectFrom('customerreview').select('review_id')
    .where('review_id', '=', id).where('review_status', '=', 'published').where('deleted_at', 'is', null).executeTakeFirst()));
  res.status(201).json({ reported: true });
});

// ---------------------------------------------------------------- owner

export const ownerReviewRouter = Router();

const ownerReview = (ownerId: string, id: string) =>
  db.selectFrom('customerreview as cr').innerJoin('boardinghouse as h', 'h.b_house_id', 'cr.b_house_id')
    .select('cr.review_id').where('cr.review_id', '=', id).where('h.owner_id', '=', ownerId).where('cr.deleted_at', 'is', null)
    .executeTakeFirst();

ownerReviewRouter.get('/', async (req, res) => {
  const me = currentAccount(req);
  const rows = await db.selectFrom('customerreview as cr')
    .innerJoin('boardinghouse as h', 'h.b_house_id', 'cr.b_house_id')
    .innerJoin('customer as c', 'c.cust_id', 'cr.cust_id')
    .where('h.owner_id', '=', me.id).where('cr.deleted_at', 'is', null)
    .select(['cr.review_id', 'cr.rating', 'cr.comment', 'cr.review_date', 'cr.review_status', 'cr.moderation_note',
      'cr.owner_reply', 'cr.owner_replied_at', 'h.b_house_id', 'h.place_name', 'c.cust_name'])
    .orderBy('cr.review_date', 'desc').limit(200).execute();
  res.set('Cache-Control', 'no-store');
  res.json({
    reviews: rows.map((r) => ({
      id: r.review_id, rating: r.rating, comment: r.comment, date: r.review_date.toISOString(), status: r.review_status,
      moderationNote: r.moderation_note, author: shortName(r.cust_name),
      listing: { id: r.b_house_id, name: r.place_name },
      ownerReply: r.owner_reply ? { text: r.owner_reply, date: r.owner_replied_at?.toISOString() ?? null } : null,
    })),
  });
});

const ReplyBody = z.object({ text: z.string().trim().min(2, 'Balasan minimal 2 karakter.').max(1000) }).strict();

ownerReviewRouter.post('/:id/reply', async (req, res) => {
  const me = currentAccount(req);
  const id = reviewId(req);
  const { text } = ReplyBody.parse(req.body);
  if (!(await ownerReview(me.id, id))) throw notFound('Ulasan');
  await withActor(actorOf(me), async (trx) => {
    const r = await trx.selectFrom('customerreview').select('owner_reply').where('review_id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (r.owner_reply) throw new AppError(409, 'ALREADY_REPLIED', 'Ulasan ini sudah dibalas. Balasan hanya bisa dikirim sekali.');
    await trx.updateTable('customerreview').set({ owner_reply: text }).where('review_id', '=', id).execute();
  });
  res.json({ id, reply: text });
});

ownerReviewRouter.post('/:id/report', async (req, res) => {
  const me = currentAccount(req);
  await report(req, 'owner', async (id) => Boolean(await ownerReview(me.id, id)));
  res.status(201).json({ reported: true });
});
