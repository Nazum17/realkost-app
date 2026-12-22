/**
 * Payment foundation (Midtrans Sandbox).
 *
 * Prinsip:
 *  - Status "lunas" HANYA berasal dari server Midtrans: notifikasi webhook bersignature valid,
 *    atau hasil cek status server-ke-server. Apa pun yang dikirim frontend tidak pernah
 *    mengubah status pembayaran.
 *  - Setiap notifikasi dicatat di payment_notification (append-only), termasuk yang ditolak.
 *  - Idempotent: baris pembayaran dikunci (FOR UPDATE); notifikasi berulang dicatat "duplicate".
 *  - Nominal harus sama persis dengan tagihan; selisih → ditolak dan dicatat.
 *  - Uang yang masuk untuk booking yang sudah kedaluwarsa/dibatalkan tetap dicatat dan ditandai
 *    di audit_log untuk ditangani manual (kebijakan refund belum aktif).
 *
 * Mode (env PAYMENT_MODE):
 *  - disabled          : tidak ada pembayaran online.
 *  - midtrans_sandbox  : Midtrans SANDBOX (uang palsu dari simulator Midtrans).
 *  - demo              : SIMULASI tanpa penyedia & tanpa uang (lihat payDemo). Endpoint Midtrans menolak.
 */
import { randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { actorOf, recordAudit, SYSTEM, withActor, type Trx } from '../../db/actor.js';
import { db } from '../../db/database.js';
import { sql } from 'kysely';
import type { PaymentStatus } from '../../db/types.js';
import { AppError, notFound } from '../../lib/errors.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import type { Account } from '../auth/accounts.repository.js';
import { notifyOwner } from '../booking/owner-notify.js';
import { getGateway, isPaymentConfigured, paymentNotConfigured, verifySignature, type MidtransStatus } from './midtrans.gateway.js';

type Outcome = 'applied' | 'duplicate' | 'ignored' | 'rejected_signature' | 'rejected_amount' | 'unknown_order' | 'error';

const newOrderId = (bookingId: string) => `RK-${bookingId}-${randomBytes(4).toString('hex')}`;

function presentPayment(p: { invoice_id?: number | null; provider?: string; payment_id: string; payment_status: PaymentStatus; payment_total: number; redirect_url: string | null;
  snap_token: string | null; expires_at: Date | null; paid_at: Date | null; payment_type: string | null; order_id: string | null }) {
  return {
    id: p.payment_id,
    invoiceId: p.invoice_id ?? null,
    simulated: p.provider === 'demo',
    status: p.payment_status,
    total: p.payment_total,
    orderId: p.order_id,
    method: p.payment_type,
    redirectUrl: p.payment_status === 'Unpaid' ? p.redirect_url : null,
    snapToken: p.payment_status === 'Unpaid' ? p.snap_token : null,
    expiresAt: p.expires_at?.toISOString() ?? null,
    paidAt: p.paid_at?.toISOString() ?? null,
  };
}

const paymentColumns = ['invoice_id', 'payment_id', 'payment_status', 'payment_total', 'redirect_url', 'snap_token', 'expires_at', 'paid_at', 'payment_type', 'order_id', 'booking_id', 'provider'] as const;

async function ownBooking(customerId: string, bookingId: string) {
  const b = await db.selectFrom('booking as b')
    .innerJoin('room as r', 'r.room_id', 'b.room_id')
    .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
    .select(['b.booking_id', 'b.booking_status', 'b.total_price', 'b.payment_due_at', 'r.room_number', 'h.place_name'])
    .where('b.booking_id', '=', bookingId).where('b.cust_id', '=', customerId).executeTakeFirst();
  if (!b) throw notFound('Booking');
  return b;
}

export async function getPayment(customer: Account, bookingId: string) {
  await ownBooking(customer.id, bookingId);
  const p = await db.selectFrom('payment').select(paymentColumns).where('booking_id', '=', bookingId)
    .orderBy('created_at', 'desc').orderBy('payment_id', 'desc').executeTakeFirst();
  // Yang dibayar sekarang = tagihan Unpaid paling awal (bulan ke-1 + deposit), bukan total seluruh masa sewa.
  const due = await db.selectFrom('rent_invoice').select('amount').where('booking_id', '=', bookingId)
    .where('invoice_status', '=', 'Unpaid').orderBy('period_no').executeTakeFirst();
  return {
    mode: env.PAYMENT_MODE, configured: isPaymentConfigured() || env.PAYMENT_MODE === 'demo',
    payment: p ? presentPayment(p) : null, amountDue: due ? Number(due.amount) : null,
  };
}

/** Membuat (atau memakai ulang) tagihan Midtrans untuk booking yang menunggu pembayaran. */
export async function startPayment(customer: Account, bookingId: string) {
  if (env.PAYMENT_MODE === 'demo') {
    throw new AppError(409, 'PAYMENT_MODE_DEMO', 'Server ini memakai pembayaran simulasi. Gunakan tombol "Bayar (simulasi)".');
  }
  if (!isPaymentConfigured()) throw paymentNotConfigured();
  const b = await ownBooking(customer.id, bookingId);
  if (b.booking_status !== 'AwaitingPayment' || !b.payment_due_at || b.payment_due_at.getTime() <= Date.now()) {
    throw new AppError(409, 'INVALID_STATUS', 'Booking ini tidak sedang menunggu pembayaran.');
  }

  // Tagihan terbuka yang masih berlaku dipakai ulang (satu tagihan terbuka per booking — dijaga indeks unik).
  const open = await db.selectFrom('payment').select(paymentColumns)
    .where('booking_id', '=', bookingId).where('payment_status', '=', 'Unpaid').where('provider', '=', 'midtrans').executeTakeFirst();
  if (open?.redirect_url && open.expires_at && open.expires_at.getTime() > Date.now()) return presentPayment(open);

  let payment;
  try {
    payment = await withActor(actorOf(customer), async (trx) => {
      if (open) {
        // Tagihan lama tanpa token (pembuatan sebelumnya gagal) ditutup dulu.
        await trx.updateTable('payment').set({ payment_status: 'Cancelled' }).where('payment_id', '=', open.payment_id).execute();
      }
      return trx.insertInto('payment').values({
        booking_id: bookingId,
        provider: 'midtrans',
        payment_status: 'Unpaid',
        order_id: newOrderId(bookingId),
        payment_method: 'midtrans_snap',
        expires_at: b.payment_due_at,
      }).returning(paymentColumns).executeTakeFirstOrThrow();
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'Tagihan sedang dibuat. Muat ulang halaman sebentar lagi.');
    throw err;
  }

  const minutes = Math.max(1, Math.floor((b.payment_due_at.getTime() - Date.now()) / 60_000));
  try {
    const snap = await getGateway().createSnapTransaction({
      orderId: payment.order_id!,
      grossAmount: Math.round(payment.payment_total),
      expiryMinutes: minutes,
      itemName: `Sewa ${b.place_name} kamar ${b.room_number ?? ''}`.trim(),
      customer: { name: customer.name, email: customer.email, phone: customer.phone },
      finishUrl: `${env.CORS_ORIGIN}/akun/booking/${bookingId}?pembayaran=selesai`,
    });
    const updated = await withActor(SYSTEM, (trx) =>
      trx.updateTable('payment').set({ snap_token: snap.token, redirect_url: snap.redirectUrl })
        .where('payment_id', '=', payment.payment_id).returning(paymentColumns).executeTakeFirstOrThrow());
    return presentPayment(updated);
  } catch (err) {
    await withActor(SYSTEM, (trx) => trx.updateTable('payment').set({ payment_status: 'Cancelled' })
      .where('payment_id', '=', payment.payment_id).where('payment_status', '=', 'Unpaid').execute());
    throw err;
  }
}

/**
 * Cek status langsung ke Midtrans (server-ke-server). Dipakai saat customer kembali dari halaman
 * pembayaran — webhook tidak bisa menjangkau server lokal saat pengembangan.
 */
export async function refreshPayment(customer: Account, bookingId: string) {
  if (!isPaymentConfigured()) throw paymentNotConfigured();
  await ownBooking(customer.id, bookingId);
  const open = await db.selectFrom('payment').select(['order_id'])
    .where('booking_id', '=', bookingId).where('provider', '=', 'midtrans')
    .orderBy('created_at', 'desc').orderBy('payment_id', 'desc').executeTakeFirst();
  if (open?.order_id) {
    const status = await getGateway().getStatus(open.order_id);
    await handleProviderStatus(status, 'status_check');
  }
  return getPayment(customer, bookingId);
}

// ---------------------------------------------------------------- notifikasi

function mapStatus(n: MidtransStatus): PaymentStatus | 'pending' | 'challenge' | null {
  switch (n.transaction_status) {
    case 'settlement':
      return 'Paid';
    case 'capture':
      return n.fraud_status === 'accept' || n.fraud_status === undefined ? 'Paid' : 'challenge';
    case 'pending':
      return 'pending';
    case 'deny':
    case 'failure':
      return 'Failed';
    case 'cancel':
      return 'Cancelled';
    case 'expire':
      return 'Expired';
    case 'refund':
    case 'partial_refund':
      return 'Refunded';
    default:
      return null;
  }
}

async function logNotification(n: MidtransStatus, signatureValid: boolean, outcome: Outcome, source: string) {
  await db.insertInto('payment_notification').values({
    provider: 'midtrans',
    order_id: typeof n.order_id === 'string' ? n.order_id.slice(0, 64) : null,
    transaction_id: typeof n.transaction_id === 'string' ? n.transaction_id.slice(0, 100) : null,
    transaction_status: typeof n.transaction_status === 'string' ? n.transaction_status.slice(0, 30) : null,
    status_code: typeof n.status_code === 'string' ? n.status_code.slice(0, 5) : null,
    gross_amount: typeof n.gross_amount === 'string' ? n.gross_amount.slice(0, 30) : null,
    signature_valid: signatureValid,
    outcome,
    // Signature salah = bisa dikirim siapa saja → hanya ringkasan yang disimpan (tabel append-only, cegah pengisian sampah).
    payload: JSON.stringify(signatureValid ? { source, ...n } : { source, order_id: n.order_id ?? null, transaction_status: n.transaction_status ?? null, truncated: true }),
  }).execute();
}

async function apply(trx: Trx, n: MidtransStatus): Promise<Outcome> {
  const p = await trx.selectFrom('payment').select(paymentColumns)
    .where('order_id', '=', n.order_id!).where('provider', '=', 'midtrans').forUpdate().executeTakeFirst();
  if (!p) return 'unknown_order';

  const amount = Number(n.gross_amount);
  if (!Number.isFinite(amount) || Math.round(amount * 100) !== Math.round(p.payment_total * 100)) {
    await recordAudit(trx, 'payment.amount_mismatch', { type: 'payment', id: p.payment_id }, { expected: p.payment_total, received: n.gross_amount });
    return 'rejected_amount';
  }

  const target = mapStatus(n);
  const providerFields = {
    provider_status: n.transaction_status?.slice(0, 30) ?? null,
    fraud_status: typeof n.fraud_status === 'string' ? n.fraud_status.slice(0, 20) : null,
    payment_type: typeof n.payment_type === 'string' ? n.payment_type.slice(0, 40) : null,
    provider_transaction_id: typeof n.transaction_id === 'string' ? n.transaction_id.slice(0, 100) : null,
  };

  if (target === null || target === 'pending' || target === 'challenge') {
    if (p.payment_status === 'Unpaid') await trx.updateTable('payment').set(providerFields).where('payment_id', '=', p.payment_id).execute();
    return 'ignored';
  }
  if (p.payment_status === target) return 'duplicate';

  if (target === 'Paid') {
    if (p.payment_status !== 'Unpaid') {
      // Uang masuk untuk tagihan yang sudah ditutup: catat & tandai untuk refund manual.
      await recordAudit(trx, 'payment.late_settlement', { type: 'payment', id: p.payment_id },
        { order_id: n.order_id, status: p.payment_status, amount: n.gross_amount, action_required: 'manual_refund_review' });
      return 'ignored';
    }
    await trx.updateTable('payment').set({ ...providerFields, payment_status: 'Paid', paid_at: new Date() })
      .where('payment_id', '=', p.payment_id).execute();
    const booking = await trx.selectFrom('booking').select(['booking_status']).where('booking_id', '=', p.booking_id).forUpdate().executeTakeFirstOrThrow();
    if (booking.booking_status === 'AwaitingPayment') {
      // Trigger memastikan tagihan bulan 1 lunas sebelum Confirmed.
      await trx.updateTable('booking').set({ booking_status: 'Confirmed' }).where('booking_id', '=', p.booking_id).execute();
    } else if (!(p.invoice_id !== null && (MONTHLY_PAYABLE as readonly string[]).includes(booking.booking_status))) {
      await recordAudit(trx, 'payment.paid_without_booking', { type: 'payment', id: p.payment_id },
        { booking_id: p.booking_id, booking_status: booking.booking_status, action_required: 'manual_refund_review' });
    }
    return 'applied';
  }

  if (target === 'Refunded') {
    if (p.payment_status !== 'Paid') return 'ignored';
    await trx.updateTable('payment').set({ ...providerFields, payment_status: 'Refunded' }).where('payment_id', '=', p.payment_id).execute();
    await recordAudit(trx, 'payment.refunded', { type: 'payment', id: p.payment_id }, { booking_id: p.booking_id });
    return 'applied';
  }

  // Failed / Expired / Cancelled hanya menutup tagihan yang masih terbuka.
  if (p.payment_status !== 'Unpaid') return 'ignored';
  await trx.updateTable('payment').set({ ...providerFields, payment_status: target }).where('payment_id', '=', p.payment_id).execute();
  return 'applied';
}

export interface NotificationResult {
  outcome: Outcome;
  httpStatus: number;
}

export async function handleProviderStatus(n: MidtransStatus, source: 'webhook' | 'status_check'): Promise<NotificationResult> {
  if (!isPaymentConfigured()) throw paymentNotConfigured();
  const signatureValid = verifySignature(n);
  if (!signatureValid) {
    await logNotification(n, false, 'rejected_signature', source);
    return { outcome: 'rejected_signature', httpStatus: 403 };
  }
  try {
    const outcome = await withActor(SYSTEM, (trx) => apply(trx, n));
    await logNotification(n, true, outcome, source);
    if (outcome === 'applied' && n.order_id) await notifyIfConfirmed(n.order_id);
    return { outcome, httpStatus: 200 };
  } catch (err) {
    await logNotification(n, true, 'error', source).catch(() => undefined);
    throw err;
  }
}

// ---------------------------------------------------------------- pembayaran simulasi (demo)

export const demoPaymentDisabled = () =>
  new AppError(404, 'NOT_FOUND', 'Pembayaran simulasi tidak aktif di server ini.');

/** Status booking yang tagihan bulanannya bisa dibayar setelah dikonfirmasi. */
export const MONTHLY_PAYABLE = ['Confirmed', 'Active', 'Completed'] as const;

/**
 * Pembayaran SIMULASI untuk demo kuliah (PAYMENT_MODE=demo). Tidak ada uang, tidak ada penyedia.
 *
 * Selalu melunasi tagihan terbuka TERTUA booking (trigger yang memilih & mengisi nominalnya):
 *  - booking AwaitingPayment → tagihan bulan 1 (sewa + deposit), lalu booking → Confirmed;
 *  - booking Confirmed/Active/Completed → tagihan bulan berikutnya.
 * Tanpa `invoiceId` hanya pembayaran awal (AwaitingPayment). Dengan `invoiceId`, tagihan itu harus
 * tagihan terbuka tertua (bayar berurutan).
 *
 * Satu transaksi: kunci booking (FOR UPDATE) → buat payment sebagai customer → sebagai system:
 * payment Paid (trigger melunasi tagihan & membekukan komisi), booking Confirmed bila perlu → audit.
 */
export async function payDemo(customer: Account, bookingId: string, invoiceId?: number) {
  if (env.PAYMENT_MODE !== 'demo') throw demoPaymentDisabled();
  await ownBooking(customer.id, bookingId);

  const result = await withActor(actorOf(customer), async (trx) => {
    const b = await trx.selectFrom('booking').select(['booking_status', 'payment_due_at'])
      .where('booking_id', '=', bookingId).where('cust_id', '=', customer.id).forUpdate().executeTakeFirst();
    if (!b) throw notFound('Booking');
    const awaiting = b.booking_status === 'AwaitingPayment' && !!b.payment_due_at && b.payment_due_at.getTime() > Date.now();
    // Tanpa invoiceId (tombol bayar di halaman booking) hanya pembayaran awal yang diproses: klik ganda → 409.
    const monthly = invoiceId !== undefined && (MONTHLY_PAYABLE as readonly string[]).includes(b.booking_status);
    if (!awaiting && !monthly) {
      throw new AppError(409, 'INVALID_STATUS', 'Booking ini tidak sedang menunggu pembayaran.');
    }
    const next = await trx.selectFrom('rent_invoice').select(['invoice_id', 'period_no'])
      .where('booking_id', '=', bookingId).where('invoice_status', '=', 'Unpaid')
      .orderBy('period_no').limit(1).executeTakeFirst();
    if (!next) throw new AppError(409, 'NOTHING_TO_PAY', 'Semua tagihan booking ini sudah lunas.');
    if (invoiceId !== undefined && next.invoice_id !== invoiceId) {
      const wanted = await trx.selectFrom('rent_invoice').select('invoice_status').where('invoice_id', '=', invoiceId).executeTakeFirst();
      if (wanted?.invoice_status !== 'Unpaid') throw new AppError(409, 'INVOICE_CLOSED', 'Tagihan ini sudah lunas atau dibatalkan.');
      throw new AppError(409, 'PAY_EARLIER_FIRST', `Bayar dulu tagihan bulan ke-${next.period_no}.`);
    }

    const created = await trx.insertInto('payment').values({
      booking_id: bookingId,
      provider: 'demo',
      payment_status: 'Unpaid',
      order_id: `DEMO-${bookingId}-${randomBytes(4).toString('hex')}`,
      payment_method: 'demo_simulation',
      expires_at: awaiting ? b.payment_due_at : null,
    }).returning(['payment_id']).executeTakeFirstOrThrow();

    await sql`select set_config('realkost.actor_type', 'system', true), set_config('realkost.actor_id', '', true)`.execute(trx);
    const paid = await trx.updateTable('payment')
      .set({ payment_status: 'Paid', paid_at: new Date(), payment_type: 'simulasi', provider_status: 'demo_settlement' })
      .where('payment_id', '=', created.payment_id).returning(paymentColumns).executeTakeFirstOrThrow();
    if (awaiting) {
      await trx.updateTable('booking').set({ booking_status: 'Confirmed' }).where('booking_id', '=', bookingId).execute();
    }
    await recordAudit(trx, 'payment.demo_paid', { type: 'payment', id: created.payment_id },
      { booking_id: bookingId, customer_id: customer.id, amount: paid.payment_total, invoice_id: next.invoice_id, period: next.period_no, simulated: true });
    return { paid, confirmed: awaiting };
  }).catch((err: unknown) => {
    if (isUniqueViolation(err)) throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'Masih ada tagihan lain yang terbuka untuk booking ini.');
    throw err;
  });

  if (result.confirmed) await notifyOwner('owner_booking_paid', bookingId);
  return presentPayment(result.paid);
}

/** Pemberitahuan pemilik bila notifikasi Midtrans baru saja melunasi booking (bukan refund/gagal). */
async function notifyIfConfirmed(orderId: string) {
  const p = await db.selectFrom('payment').innerJoin('booking', 'booking.booking_id', 'payment.booking_id')
    .select(['payment.booking_id', 'payment.payment_status', 'booking.booking_status'])
    .where('payment.order_id', '=', orderId).executeTakeFirst();
  if (p?.payment_status === 'Paid' && p.booking_status === 'Confirmed') await notifyOwner('owner_booking_paid', p.booking_id);
}
