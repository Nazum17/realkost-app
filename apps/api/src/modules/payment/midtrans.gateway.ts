/**
 * Gateway Midtrans — SANDBOX SAJA.
 *
 * URL sandbox ditulis tetap di kode (bukan dari env) supaya tidak mungkin tanpa sengaja
 * memanggil endpoint produksi. Pembayaran produksi butuh persetujuan pemilik produk dan
 * perubahan kode yang disengaja.
 *
 * Gateway dibuat sebagai interface agar tes bisa mengganti PANGGILAN HTTP keluar saja.
 * Verifikasi signature, pencocokan nominal, idempotensi, dan perubahan status tetap memakai
 * kode produksi di payment.service.ts.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';

const SNAP_URL = 'https://app.sandbox.midtrans.com/snap/v1/transactions';
const STATUS_URL = (orderId: string) => `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(orderId)}/status`;

export interface SnapRequest {
  orderId: string;
  grossAmount: number;
  expiryMinutes: number;
  itemName: string;
  customer: { name: string; email: string; phone: string | null };
  finishUrl: string;
}

export interface SnapResult {
  token: string;
  redirectUrl: string;
}

/** Bentuk notifikasi/status Midtrans yang dipakai. Field lain disimpan apa adanya di payload. */
export interface MidtransStatus {
  order_id?: string;
  transaction_id?: string;
  transaction_status?: string;
  status_code?: string;
  gross_amount?: string;
  signature_key?: string;
  fraud_status?: string;
  payment_type?: string;
  [key: string]: unknown;
}

export interface PaymentGateway {
  createSnapTransaction(req: SnapRequest): Promise<SnapResult>;
  getStatus(orderId: string): Promise<MidtransStatus>;
}

export const paymentNotConfigured = () =>
  new AppError(503, 'PAYMENT_NOT_CONFIGURED', 'Pembayaran online belum diaktifkan. Kunci Midtrans Sandbox belum dipasang di server.');

function serverKey(): string {
  if (!env.MIDTRANS_SERVER_KEY) throw paymentNotConfigured();
  return env.MIDTRANS_SERVER_KEY;
}

/** Midtrans hanya aktif di mode midtrans_sandbox DAN bila kunci sandbox terpasang. */
export const isPaymentConfigured = () => env.PAYMENT_MODE === 'midtrans_sandbox' && Boolean(env.MIDTRANS_SERVER_KEY);

/** Signature resmi Midtrans: SHA512(order_id + status_code + gross_amount + ServerKey). */
export function expectedSignature(orderId: string, statusCode: string, grossAmount: string, key = serverKey()): string {
  return createHash('sha512').update(`${orderId}${statusCode}${grossAmount}${key}`).digest('hex');
}

export function verifySignature(n: MidtransStatus): boolean {
  if (!isPaymentConfigured()) return false;
  const { order_id, status_code, gross_amount, signature_key } = n;
  if (typeof order_id !== 'string' || typeof status_code !== 'string' || typeof gross_amount !== 'string' || typeof signature_key !== 'string') {
    return false;
  }
  const expected = Buffer.from(expectedSignature(order_id, status_code, gross_amount), 'utf8');
  const given = Buffer.from(signature_key.toLowerCase(), 'utf8');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** "yyyy-MM-dd HH:mm:ss +0700" (format waktu yang diminta Snap API). */
function jakartaTimestamp(d: Date): string {
  const t = new Date(d.getTime() + 7 * 3600_000).toISOString();
  return `${t.slice(0, 10)} ${t.slice(11, 19)} +0700`;
}

class MidtransSandboxGateway implements PaymentGateway {
  private auth() {
    return `Basic ${Buffer.from(`${serverKey()}:`).toString('base64')}`;
  }

  async createSnapTransaction(req: SnapRequest): Promise<SnapResult> {
    const res = await fetch(SNAP_URL, {
      method: 'POST',
      headers: { Authorization: this.auth(), 'Content-Type': 'application/json', Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        transaction_details: { order_id: req.orderId, gross_amount: req.grossAmount },
        item_details: [{ id: req.orderId, price: req.grossAmount, quantity: 1, name: req.itemName.slice(0, 50) }],
        customer_details: { first_name: req.customer.name.slice(0, 50), email: req.customer.email, phone: req.customer.phone ?? undefined },
        expiry: { start_time: jakartaTimestamp(new Date()), unit: 'minutes', duration: req.expiryMinutes },
        callbacks: { finish: req.finishUrl },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { token?: string; redirect_url?: string };
    if (!res.ok || !body.token || !body.redirect_url) {
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Penyedia pembayaran sedang tidak bisa dihubungi. Coba lagi beberapa saat.');
    }
    return { token: body.token, redirectUrl: body.redirect_url };
  }

  async getStatus(orderId: string): Promise<MidtransStatus> {
    const res = await fetch(STATUS_URL(orderId), {
      headers: { Authorization: this.auth(), Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Status pembayaran belum bisa dicek. Coba lagi beberapa saat.');
    return (await res.json()) as MidtransStatus;
  }
}

let gateway: PaymentGateway = new MidtransSandboxGateway();
export const getGateway = () => gateway;
/** Hanya untuk tes: mengganti panggilan HTTP keluar. */
export function setGatewayForTests(g: PaymentGateway | null) {
  if (env.NODE_ENV !== 'test') throw new Error('setGatewayForTests hanya untuk NODE_ENV=test');
  gateway = g ?? new MidtransSandboxGateway();
}
