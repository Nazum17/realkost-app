/**
 * /api/v1/admin/moderation — verifikasi listing oleh Moderator & Super Admin.
 * Setiap perubahan status listing dicatat otomatis ke audit_log oleh trigger database
 * (pelaku = admin yang login, lewat withActor).
 */
import { Router, type Request } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { actorOf, withActor } from '../../db/actor.js';
import { db } from '../../db/database.js';
import type { ListingStatus } from '../../db/types.js';
import { AppError, notFound } from '../../lib/errors.js';
import { currentAccount, requireAdmin } from '../../middleware/auth.js';
import { maskEmail } from '../admin/admin.routes.js';
import { toLocation, usablePhotoUrl } from '../listings/listings.presenters.js';
import { findHouseFacilityIds, findListingPhotos, findListingRooms } from '../property/property.repository.js';
import { presentRoom, submitBlockers } from '../property/property.service.js';
import { reviewModerationRouter } from '../reviews/review-moderation.routes.js';

export const moderationRouter = Router();
moderationRouter.use(requireAdmin('super_admin', 'moderator'));
moderationRouter.use('/reviews', reviewModerationRouter);

const IdParam = z.string().regex(/^[0-9]{1,10}$/);
const listingId = (req: Request) => {
  const id = IdParam.safeParse(req.params.id);
  if (!id.success) throw notFound('Listing');
  return id.data;
};

const QueueQuery = z.object({
  status: z.enum(['pending_review', 'approved', 'rejected', 'suspended', 'draft']).default('pending_review'),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
const PAGE_SIZE = 20;

moderationRouter.get('/summary', async (_req, res) => {
  const rows = await db.selectFrom('boardinghouse').where('deleted_at', 'is', null)
    .select(['listing_status', sql<number>`count(*)`.as('n')]).groupBy('listing_status').execute();
  const counts = Object.fromEntries(rows.map((r) => [r.listing_status, r.n]));
  const reports = await db.selectFrom('review_report').where('report_status', '=', 'open')
    .select(sql<number>`count(*)`.as('n')).executeTakeFirstOrThrow();
  res.json({ listings: counts, openReviewReports: reports.n });
});

moderationRouter.get('/listings', async (req, res) => {
  const { status, q, page } = QueueQuery.parse(req.query);
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const rows = await db
    .selectFrom('boardinghouse as h')
    .innerJoin('owner as o', 'o.owner_id', 'h.owner_id')
    .where('h.deleted_at', 'is', null)
    .where('h.listing_status', '=', status)
    .$if(!!like, (qb) => qb.where((eb) => eb.or([eb('h.place_name', 'ilike', like!), eb('h.city', 'ilike', like!), eb('o.owner_name', 'ilike', like!)])))
    .select([
      'h.b_house_id', 'h.place_name', 'h.city', 'h.district', 'h.house_type', 'h.listing_status', 'h.submitted_at',
      'h.reviewed_at', 'h.moderation_note', 'o.owner_name',
      sql<number>`(select count(*) from room r where r.b_house_id = h.b_house_id and r.deleted_at is null)`.as('rooms'),
      sql<number>`(select count(*) from roomphoto p where p.b_house_id = h.b_house_id and p.deleted_at is null)`.as('photos'),
      // Pernah ditolak sebelumnya? Membantu moderator melihat pengajuan ulang.
      sql<number>`(select count(*) from audit_log a where a.target_type = 'listing' and a.target_id = h.b_house_id
                   and a.action = 'listing.status_change' and a.details->>'to' = 'rejected')`.as('previous_rejections'),
      sql<number>`count(*) over ()`.as('total'),
    ])
    // Antrean: yang paling lama menunggu di atas.
    .orderBy(status === 'pending_review' ? sql`h.submitted_at asc nulls last` : sql`coalesce(h.reviewed_at, h.updated_at) desc`)
    .orderBy('h.b_house_id')
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE)
    .execute();
  res.set('Cache-Control', 'no-store');
  res.json({
    status,
    page,
    pageSize: PAGE_SIZE,
    total: rows[0]?.total ?? 0,
    listings: rows.map((h) => ({
      id: h.b_house_id, name: h.place_name, city: h.city, district: h.district, type: h.house_type, status: h.listing_status,
      ownerName: h.owner_name, rooms: h.rooms, photos: h.photos, previousRejections: h.previous_rejections,
      submittedAt: h.submitted_at?.toISOString() ?? null, reviewedAt: h.reviewed_at?.toISOString() ?? null,
      moderationNote: h.moderation_note,
    })),
  });
});

moderationRouter.get('/listings/:id', async (req, res) => {
  const me = currentAccount(req);
  const id = listingId(req);
  const house = await db
    .selectFrom('boardinghouse as h')
    .innerJoin('owner as o', 'o.owner_id', 'h.owner_id')
    .where('h.b_house_id', '=', id)
    .where('h.deleted_at', 'is', null)
    .select([
      'h.b_house_id', 'h.place_name', 'h.address', 'h.city', 'h.district', 'h.house_type', 'h.description', 'h.rules',
      'h.extra_info', 'h.latitude', 'h.longitude', 'h.listing_status', 'h.moderation_note', 'h.submitted_at', 'h.reviewed_at', 'h.created_at',
      'o.owner_id', 'o.owner_name', 'o.owner_email', 'o.owner_phone_num', 'o.account_status', 'o.email_verified_at',
    ])
    .executeTakeFirst();
  if (!house) throw notFound('Listing');

  const [facilityIds, rooms, photos, history, facilities] = await Promise.all([
    findHouseFacilityIds(id),
    findListingRooms(id),
    findListingPhotos(id),
    db.selectFrom('audit_log as a')
      .leftJoin('admin as ad', (j) => j.onRef('ad.admin_id', '=', 'a.actor_id').on('a.actor_type', '=', 'admin'))
      .where('a.target_type', '=', 'listing').where('a.target_id', '=', id)
      .select(['a.audit_id', 'a.action', 'a.actor_type', 'a.details', 'a.created_at', 'ad.admin_name'])
      .orderBy('a.created_at', 'desc').orderBy('a.audit_id', 'desc').limit(50).execute(),
    db.selectFrom('facility').select(['facility_id', 'facility_name', 'facility_type']).execute(),
  ]);
  const name = new Map(facilities.map((f) => [f.facility_id, f.facility_name]));
  const isSuper = me.role === 'super_admin';
  res.set('Cache-Control', 'no-store');
  res.json({
    listing: {
      id: house.b_house_id, name: house.place_name, address: house.address, city: house.city, district: house.district,
      type: house.house_type, description: house.description, rules: house.rules, extraInfo: house.extra_info,
      location: toLocation(house.latitude, house.longitude),
      status: house.listing_status, moderationNote: house.moderation_note,
      submittedAt: house.submitted_at?.toISOString() ?? null, reviewedAt: house.reviewed_at?.toISOString() ?? null,
      createdAt: house.created_at.toISOString(),
      facilities: facilityIds.map((f) => ({ id: f, name: name.get(f) ?? f })),
      completeness: submitBlockers(house, rooms.length, photos.filter((p) => usablePhotoUrl(p.photo_url)).length),
      owner: {
        id: house.owner_id,
        name: house.owner_name,
        email: isSuper ? house.owner_email : maskEmail(house.owner_email),
        phone: isSuper ? house.owner_phone_num : null,
        status: house.account_status,
        emailVerified: house.email_verified_at !== null,
      },
      rooms: rooms.map((r) => ({ ...presentRoom(r), facilities: r.facility_ids.map((f) => ({ id: f, name: name.get(f) ?? f })) })),
      photos: photos.map((p) => ({
        id: p.photo_id, roomId: p.room_id, url: usablePhotoUrl(p.photo_url), thumbUrl: usablePhotoUrl(p.thumb_url ?? p.photo_url),
        width: p.width, height: p.height,
      })),
      history: history.map((h) => ({
        id: h.audit_id, action: h.action, actorType: h.actor_type, actorName: h.admin_name,
        details: h.details, at: h.created_at.toISOString(),
      })),
    },
  });
});

const Reason = z.object({
  reason: z.string().trim().min(10, 'Tuliskan alasan yang jelas, minimal 10 karakter.').max(1000),
}).strict();

async function moderate(req: Request, from: ListingStatus[], to: ListingStatus, note: string | null) {
  const me = currentAccount(req);
  const id = listingId(req);
  await withActor(actorOf(me), async (trx) => {
    const row = await trx.selectFrom('boardinghouse').select('listing_status')
      .where('b_house_id', '=', id).where('deleted_at', 'is', null).forUpdate().executeTakeFirst();
    if (!row) throw notFound('Listing');
    if (!from.includes(row.listing_status)) {
      throw new AppError(409, 'INVALID_STATUS', 'Status listing sudah berubah. Muat ulang halaman untuk melihat status terbaru.');
    }
    // Trigger mencatat audit listing.status_change {from, to, note} atas nama admin ini.
    await trx.updateTable('boardinghouse').set({ listing_status: to, moderation_note: note })
      .where('b_house_id', '=', id).execute();
  });
  return id;
}

moderationRouter.post('/listings/:id/approve', async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  const id = await moderate(req, ['pending_review'], 'approved', null);
  res.json({ id, status: 'approved' });
});

moderationRouter.post('/listings/:id/reject', async (req, res) => {
  const { reason } = Reason.parse(req.body);
  const id = await moderate(req, ['pending_review'], 'rejected', reason);
  res.json({ id, status: 'rejected' });
});

moderationRouter.post('/listings/:id/suspend', async (req, res) => {
  const { reason } = Reason.parse(req.body);
  const id = await moderate(req, ['approved'], 'suspended', reason);
  res.json({ id, status: 'suspended' });
});

moderationRouter.post('/listings/:id/reinstate', async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  const id = await moderate(req, ['suspended'], 'approved', null);
  res.json({ id, status: 'approved' });
});

// ---------------------------------------------------------------- audit log

const AuditQuery = z.object({
  targetType: z.enum(['listing', 'room', 'review', 'review_report', 'customer', 'owner', 'admin', 'booking', 'payment', 'platform_setting']).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

moderationRouter.get('/audit', async (req, res) => {
  const { targetType, page } = AuditQuery.parse(req.query);
  const rows = await db
    .selectFrom('audit_log as a')
    .leftJoin('admin as ad', (j) => j.onRef('ad.admin_id', '=', 'a.actor_id').on('a.actor_type', '=', 'admin'))
    .leftJoin('owner as ow', (j) => j.onRef('ow.owner_id', '=', 'a.actor_id').on('a.actor_type', '=', 'owner'))
    .leftJoin('customer as cu', (j) => j.onRef('cu.cust_id', '=', 'a.actor_id').on('a.actor_type', '=', 'customer'))
    .$if(!!targetType, (qb) => qb.where('a.target_type', '=', targetType!))
    .select(['a.audit_id', 'a.action', 'a.actor_type', 'a.actor_id', 'a.target_type', 'a.target_id', 'a.details', 'a.created_at',
      sql<string | null>`coalesce(ad.admin_name, ow.owner_name, cu.cust_name)`.as('actor_name'), sql<number>`count(*) over ()`.as('total')])
    .orderBy('a.created_at', 'desc').orderBy('a.audit_id', 'desc')
    .limit(50).offset((page - 1) * 50)
    .execute();
  res.set('Cache-Control', 'no-store');
  res.json({
    page,
    total: rows[0]?.total ?? 0,
    entries: rows.map((r) => ({
      id: r.audit_id, action: r.action, actorType: r.actor_type, actorId: r.actor_id, actorName: r.actor_name,
      targetType: r.target_type, targetId: r.target_id, details: r.details, at: r.created_at.toISOString(),
    })),
  });
});
