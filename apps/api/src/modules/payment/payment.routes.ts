import express, { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { badRequest, notFound } from '../../lib/errors.js';
import { currentAccount } from '../../middleware/auth.js';
import { IdParam } from '../booking/booking.schema.js';
import type { MidtransStatus } from './midtrans.gateway.js';
import * as payments from './payment.service.js';

/** /api/v1/customer/bookings/:id/payment — dipasang di bawah customerRouter (sudah wajib login customer). */
export const customerPaymentRouter = Router({ mergeParams: true });

const bookingId = (req: Request) => {
  const id = IdParam.safeParse((req.params as Record<string, string>).id);
  if (!id.success) throw notFound('Booking');
  return id.data;
};

customerPaymentRouter.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await payments.getPayment(currentAccount(req), bookingId(req)));
});

// Membuat tagihan Snap. Nominal TIDAK diterima dari klien; diambil dari booking.
customerPaymentRouter.post('/', async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  res.status(201).json({ payment: await payments.startPayment(currentAccount(req), bookingId(req)) });
});

// Pembayaran SIMULASI (hanya bila PAYMENT_MODE=demo; selain itu 404). Tidak menerima data apa pun dari klien.
customerPaymentRouter.post('/demo', async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  res.set('Cache-Control', 'no-store');
  res.status(201).json({ payment: await payments.payDemo(currentAccount(req), bookingId(req)) });
});

// Cek status ke Midtrans (server-ke-server). Body diabaikan: status dari klien tidak dipercaya.
customerPaymentRouter.post('/refresh', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await payments.refreshPayment(currentAccount(req), bookingId(req)));
});

/**
 * Webhook Midtrans: POST /api/v1/payments/midtrans/notification
 * Dipasang SEBELUM middleware sesi/CSRF (pemanggilnya server Midtrans, bukan browser).
 * Keasliannya dibuktikan lewat signature_key, bukan cookie atau Origin.
 */
export const paymentWebhookRouter = Router();
paymentWebhookRouter.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));
paymentWebhookRouter.use(express.json({ limit: '32kb' }));

const Notification = z.object({
  order_id: z.string().min(1).max(64),
  status_code: z.string().min(1).max(5),
  gross_amount: z.string().min(1).max(30),
  signature_key: z.string().min(1).max(256),
  transaction_status: z.string().max(30).optional(),
}).loose();

paymentWebhookRouter.post('/midtrans/notification', async (req, res) => {
  const parsed = Notification.safeParse(req.body);
  if (!parsed.success) throw badRequest('Notifikasi tidak valid.');
  const result = await payments.handleProviderStatus(parsed.data as MidtransStatus, 'webhook');
  res.status(result.httpStatus).json({ outcome: result.outcome });
});
