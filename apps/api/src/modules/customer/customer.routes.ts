/** Data milik Customer yang sedang login. cust_id SELALU dari sesi (anti-IDOR). */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { currentAccount, requireAccount } from '../../middleware/auth.js';
import { BookingBody, CancelBody, IdParam } from '../booking/booking.schema.js';
import * as bookings from '../booking/booking.service.js';
import * as invoices from '../invoice/invoice.service.js';
import { chatRouter } from '../chat/chat.routes.js';
import { complaintRouter } from '../complaint/complaint.routes.js';
import { customerPaymentRouter } from '../payment/payment.routes.js';
import { customerReviewRouter } from '../reviews/reviews.routes.js';

export const customerRouter = Router();
customerRouter.use(requireAccount('customer'));

const bookingId = (req: Request) => {
  const id = IdParam.safeParse(req.params.id);
  if (!id.success) throw notFound('Booking');
  return id.data;
};

customerRouter.get('/bookings', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ bookings: await bookings.listCustomerBookings(currentAccount(req).id) });
});

customerRouter.post('/bookings', async (req, res) => {
  const me = currentAccount(req);
  const id = await bookings.createBooking(me, BookingBody.parse(req.body));
  res.status(201).json({ booking: await bookings.getCustomerBooking(me.id, id) });
});

customerRouter.get('/bookings/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ booking: await bookings.getCustomerBooking(currentAccount(req).id, bookingId(req)) });
});

customerRouter.post('/bookings/:id/cancel', async (req, res) => {
  const me = currentAccount(req);
  const id = bookingId(req);
  await bookings.cancelBooking(me, id, CancelBody.parse(req.body).reason ?? null);
  res.json({ booking: await bookings.getCustomerBooking(me.id, id) });
});

customerRouter.use('/bookings/:id/payment', customerPaymentRouter);
customerRouter.use('/reviews', customerReviewRouter);
customerRouter.use('/conversations', chatRouter('customer'));
customerRouter.use('/complaints', complaintRouter('customer'));

// ---- Tagihan bulanan & dasbor penyewa (M10)
const InvoiceQuery = z.object({
  status: z.enum(['Unpaid', 'Paid', 'Void', 'overdue']).optional(),
  bookingId: IdParam.optional(),
}).strict();

customerRouter.get('/dashboard', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await invoices.customerDashboard(currentAccount(req).id));
});

customerRouter.get('/invoices', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ invoices: await invoices.listCustomerInvoices(currentAccount(req).id, InvoiceQuery.parse(req.query)) });
});

// Bayar satu tagihan (SIMULASI, hanya PAYMENT_MODE=demo). Harus tagihan terbuka tertua booking itu.
customerRouter.post('/invoices/:id/pay-demo', async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) throw notFound('Tagihan');
  res.set('Cache-Control', 'no-store');
  res.status(201).json({ payment: await invoices.payCustomerInvoice(currentAccount(req), id.data) });
});
