/**
 * /api/v1/admin/moderation/reviews — moderasi ulasan & laporan.
 * Sembunyikan/tampilkan dan penutupan laporan tercatat di audit_log oleh trigger M07.
 */
import { Router, type Request } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { actorOf, withActor } from '../../db/actor.js';
import { db } from '../../db/database.js';
import { AppError, notFound } from '../../lib/errors.js';
import { currentAccount } from '../../middleware/auth.js';

export const reviewModerationRouter = Router();

const IdParam = z.string().regex(/^[0-9]{1,10}$/);
const param = (req: Request, what: string) => {
  const id = IdParam.safeParse(req.params.id);
  if (!id.success) throw notFound(what);
  return id.data;
};

const Note = z.object({ reason: z.string().trim().min(10, 'Tuliskan alasan minimal 10 karakter.').max(1000) }).strict();

reviewModerationRouter.get('/reports', async (req, res) => {
  const status = z.enum(['open', 'resolved', 'dismissed']).default('open').parse(req.query.status || undefined);
  const rows = await db.selectFrom('review_report as rr')
    .innerJoin('customerreview as cr', 'cr.review_id', 'rr.review_id')
    .innerJoin('boardinghouse as h', 'h.b_house_id', 'cr.b_house_id')
    .where('rr.report_status', '=', status)
    .select(['rr.report_id', 'rr.reason', 'rr.details', 'rr.reporter_type', 'rr.created_at', 'rr.resolution_note', 'rr.resolved_at',
      'cr.review_id', 'cr.rating', 'cr.comment', 'cr.review_status', 'cr.owner_reply', 'h.b_house_id', 'h.place_name',
      sql<number>`(select count(*) from review_report x where x.review_id = cr.review_id)`.as('report_count')])
    .orderBy('rr.created_at', status === 'open' ? 'asc' : 'desc')
    .limit(100).execute();
  res.set('Cache-Control', 'no-store');
  res.json({
    status,
    reports: rows.map((r) => ({
      id: r.report_id, reason: r.reason, details: r.details, reporterType: r.reporter_type, createdAt: r.created_at.toISOString(),
      resolutionNote: r.resolution_note, resolvedAt: r.resolved_at?.toISOString() ?? null, reportCount: r.report_count,
      review: { id: r.review_id, rating: r.rating, comment: r.comment, status: r.review_status, ownerReply: r.owner_reply },
      listing: { id: r.b_house_id, name: r.place_name },
    })),
  });
});

async function setReviewStatus(req: Request, status: 'hidden' | 'published', note: string | null) {
  const me = currentAccount(req);
  const id = param(req, 'Ulasan');
  await withActor(actorOf(me), async (trx) => {
    const r = await trx.selectFrom('customerreview').select('review_status').where('review_id', '=', id).where('deleted_at', 'is', null)
      .forUpdate().executeTakeFirst();
    if (!r) throw notFound('Ulasan');
    if (r.review_status === status) throw new AppError(409, 'INVALID_STATUS', status === 'hidden' ? 'Ulasan sudah disembunyikan.' : 'Ulasan sudah tampil.');
    await trx.updateTable('customerreview').set({ review_status: status, moderation_note: note }).where('review_id', '=', id).execute();
  });
  return id;
}

reviewModerationRouter.post('/:id/hide', async (req, res) => {
  const { reason } = Note.parse(req.body);
  res.json({ id: await setReviewStatus(req, 'hidden', reason), status: 'hidden' });
});

reviewModerationRouter.post('/:id/publish', async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  res.json({ id: await setReviewStatus(req, 'published', null), status: 'published' });
});

const ResolveBody = z.object({
  action: z.enum(['hide_review', 'dismiss']),
  note: z.string().trim().min(10, 'Tuliskan catatan keputusan minimal 10 karakter.').max(1000),
}).strict();

// Menutup laporan: sembunyikan ulasan (laporan "resolved") atau tolak laporan ("dismissed").
reviewModerationRouter.post('/reports/:id/resolve', async (req, res) => {
  const me = currentAccount(req);
  const id = param(req, 'Laporan');
  const body = ResolveBody.parse(req.body);
  await withActor(actorOf(me), async (trx) => {
    const rep = await trx.selectFrom('review_report').select(['report_status', 'review_id'])
      .where('report_id', '=', id).forUpdate().executeTakeFirst();
    if (!rep) throw notFound('Laporan');
    if (rep.report_status !== 'open') throw new AppError(409, 'INVALID_STATUS', 'Laporan ini sudah ditangani.');
    if (body.action === 'hide_review') {
      await trx.updateTable('customerreview').set({ review_status: 'hidden', moderation_note: body.note })
        .where('review_id', '=', rep.review_id).where('review_status', '=', 'published').execute();
      // Semua laporan terbuka untuk ulasan yang sama ikut selesai.
      await trx.updateTable('review_report').set({ report_status: 'resolved', resolution_note: body.note })
        .where('review_id', '=', rep.review_id).where('report_status', '=', 'open').execute();
    } else {
      await trx.updateTable('review_report').set({ report_status: 'dismissed', resolution_note: body.note })
        .where('report_id', '=', id).execute();
    }
  });
  res.json({ id, status: body.action === 'hide_review' ? 'resolved' : 'dismissed' });
});
