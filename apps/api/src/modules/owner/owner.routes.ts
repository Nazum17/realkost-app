/** Data milik Owner yang sedang login. owner_id SELALU dari sesi (anti-IDOR). */
import { Router, type Request } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { db } from '../../db/database.js';
import { notFound } from '../../lib/errors.js';
import { currentAccount, requireAccount } from '../../middleware/auth.js';
import { OwnerStatusFilter, RejectBody } from '../booking/booking.schema.js';
import * as bookings from '../booking/booking.service.js';
import { ownerReviewRouter } from '../reviews/reviews.routes.js';
import { chatRouter } from '../chat/chat.routes.js';
import { complaintRouter } from '../complaint/complaint.routes.js';
import { financials, ownerTenants, PeriodQuery, propertyBreakdown, resolvePeriod } from '../analytics/analytics.service.js';
import { listOwnerInvoices } from '../invoice/invoice.service.js';

export const ownerRouter = Router();
ownerRouter.use(requireAccount('owner'));
ownerRouter.use('/conversations', chatRouter('owner'));
ownerRouter.use('/complaints', complaintRouter('owner'));

const IdParam = z.string().regex(/^[0-9]{1,10}$/);

// ---------------------------------------------------------------- dasbor: analitik, penghuni, tagihan

ownerRouter.get('/analytics', async (req, res) => {
  const me = currentAccount(req);
  const period = resolvePeriod(PeriodQuery.parse(req.query));
  const [fin, properties] = await Promise.all([financials(me.id, period), propertyBreakdown(me.id, period)]);
  res.set('Cache-Control', 'no-store');
  res.json({ ...fin, properties });
});

ownerRouter.get('/tenants', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ tenants: await ownerTenants(currentAccount(req).id) });
});

const OwnerInvoiceQuery = z.object({
  status: z.enum(['Unpaid', 'Paid', 'Void', 'overdue']).optional(),
  listingId: IdParam.optional(),
  bookingId: IdParam.optional(),
}).strict();

ownerRouter.get('/invoices', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ invoices: await listOwnerInvoices(currentAccount(req).id, OwnerInvoiceQuery.parse(req.query)) });
});

ownerRouter.get('/summary', async (req, res) => {
  const me = currentAccount(req);
  const row = await db
    .selectNoFrom([
      sql<number>`(select count(*) from boardinghouse where owner_id = ${me.id} and deleted_at is null)`.as('properties'),
      sql<number>`(select count(*) from room r join boardinghouse h on h.b_house_id = r.b_house_id
                    where h.owner_id = ${me.id} and r.deleted_at is null and h.deleted_at is null)`.as('rooms'),
      sql<number>`(select count(*) from room r join boardinghouse h on h.b_house_id = r.b_house_id
                    where h.owner_id = ${me.id} and r.room_status = 'Available' and r.deleted_at is null and h.deleted_at is null)`.as('availableRooms'),
      sql<number>`(select count(*) from booking b join room r on r.room_id = b.room_id join boardinghouse h on h.b_house_id = r.b_house_id
                    where h.owner_id = ${me.id} and b.booking_status = 'Pending')`.as('pendingBookings'),
      sql<number>`(select coalesce(sum(p.payment_total), 0) from payment p join booking b on b.booking_id = p.booking_id
                    join room r on r.room_id = b.room_id join boardinghouse h on h.b_house_id = r.b_house_id
                    where h.owner_id = ${me.id} and p.payment_status = 'Paid')`.as('paidRevenue'),
      sql<number>`(select count(*) from booking b join room r on r.room_id = b.room_id join boardinghouse h on h.b_house_id = r.b_house_id
                    where h.owner_id = ${me.id} and b.booking_status = 'AwaitingPayment')`.as('awaitingPayment'),
      sql<number>`(select count(*) from boardinghouse where owner_id = ${me.id} and deleted_at is null and listing_status = 'pending_review')`.as('listingsInReview'),
    ])
    .executeTakeFirstOrThrow();
  res.json({ summary: row });
});

ownerRouter.get('/properties', async (req, res) => {
  const me = currentAccount(req);
  const rows = await db
    .selectFrom('boardinghouse as h')
    .leftJoin('room as r', (j) => j.onRef('r.b_house_id', '=', 'h.b_house_id').on('r.deleted_at', 'is', null))
    .where('h.owner_id', '=', me.id)
    .where('h.deleted_at', 'is', null)
    .groupBy(['h.b_house_id'])
    .select([
      'h.b_house_id', 'h.place_name', 'h.address', 'h.district', 'h.city', 'h.house_type', 'h.listing_status',
      sql<number>`count(r.room_id)`.as('rooms'),
      sql<number>`count(r.room_id) filter (where r.room_status = 'Available')`.as('available_rooms'),
      sql<number | null>`min(r.monthly_price)`.as('min_price'),
    ])
    .orderBy('h.place_name')
    .execute();
  res.json({
    properties: rows.map((h) => ({
      id: h.b_house_id, name: h.place_name, address: h.address, district: h.district, city: h.city, type: h.house_type,
      rooms: h.rooms, availableRooms: h.available_rooms, minPrice: h.min_price, status: h.listing_status,
    })),
  });
});

const bookingId = (req: Request) => {
  const id = IdParam.safeParse(req.params.id);
  if (!id.success) throw notFound('Booking');
  return id.data;
};

ownerRouter.get('/bookings', async (req, res) => {
  const me = currentAccount(req);
  const status = OwnerStatusFilter.parse(req.query.status || undefined);
  res.set('Cache-Control', 'no-store');
  res.json({ bookings: await bookings.listOwnerBookings(me.id, status) });
});

ownerRouter.get('/bookings/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ booking: await bookings.getOwnerBooking(currentAccount(req).id, bookingId(req)) });
});

ownerRouter.post('/bookings/:id/accept', async (req, res) => {
  const me = currentAccount(req);
  const id = bookingId(req);
  await bookings.decideBooking(me, id, 'accept', null);
  res.json({ booking: await bookings.getOwnerBooking(me.id, id) });
});

ownerRouter.post('/bookings/:id/reject', async (req, res) => {
  const me = currentAccount(req);
  const id = bookingId(req);
  await bookings.decideBooking(me, id, 'reject', RejectBody.parse(req.body).reason);
  res.json({ booking: await bookings.getOwnerBooking(me.id, id) });
});

ownerRouter.use('/reviews', ownerReviewRouter);
