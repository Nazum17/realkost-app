/**
 * Migrasi 0010: tagihan bulanan, komisi, dan chat — aturan yang dijaga database.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { SYSTEM, withActor } from '../../src/db/actor.js';
import { db } from '../../src/db/database.js';
import { assertTestDatabase, cleanupFixtures, Client, createCustomer, createOwner, makeApp, type Fixture } from '../helpers.js';
import { createApprovedListing, dbDate, withoutTriggers } from '../listing-fixtures.js';

const app = makeApp();
let owner: Fixture;
let ownerClient: Client;
const originalMode = env.PAYMENT_MODE;

beforeAll(async () => {
  await assertTestDatabase();
  env.PAYMENT_MODE = 'demo';
  owner = await createOwner();
  ownerClient = new Client(app);
  await ownerClient.signIn(owner);
});
afterAll(async () => {
  env.PAYMENT_MODE = originalMode;
  await setCommission(null);
  await cleanupFixtures();
});

async function setCommission(rate: number | null) {
  await withActor(SYSTEM, async (trx) => {
    await sql`insert into platform_setting (setting_key, setting_value) values ('commission_rate_percent', ${JSON.stringify(rate)}::jsonb)
      on conflict (setting_key) do update set setting_value = excluded.setting_value`.execute(trx);
  });
}

async function acceptedBooking(opts: { months?: number; deposit?: number } = {}) {
  const { listingId, roomIds } = await createApprovedListing(owner, { price: 750_000 });
  if (opts.deposit) {
    await withActor(SYSTEM, (trx) => trx.updateTable('boardinghouse').set({ deposit_amount: opts.deposit }).where('b_house_id', '=', listingId).execute());
  }
  const customer = await createCustomer();
  const c = new Client(app);
  await c.signIn(customer);
  const res = await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(5), months: opts.months ?? 3 });
  expect(res.status).toBe(201);
  const id = res.body.booking.id as string;
  expect((await ownerClient.post(`/owner/bookings/${id}/accept`)).status).toBe(200);
  return { id, c, customer, listingId, roomId: roomIds[0]! };
}

const invoicesOf = (bookingId: string) =>
  db.selectFrom('rent_invoice').selectAll().where('booking_id', '=', bookingId).orderBy('period_no').execute();

/** Bayar tagihan terbuka tertua lewat jalur pembayaran (customer membuat, system melunasi). */
async function payNextInvoice(bookingId: string, customerId: string) {
  return withActor({ type: 'customer', id: customerId }, async (trx) => {
    const p = await trx.insertInto('payment').values({
      booking_id: bookingId, provider: 'demo', payment_status: 'Unpaid',
      order_id: `DEMO-${bookingId}-${Math.random().toString(16).slice(2, 10)}`, payment_method: 'demo_simulation',
    }).returning(['payment_id', 'payment_total', 'invoice_id']).executeTakeFirstOrThrow();
    await sql`select set_config('realkost.actor_type', 'system', true)`.execute(trx);
    await trx.updateTable('payment').set({ payment_status: 'Paid', paid_at: new Date() }).where('payment_id', '=', p.payment_id).execute();
    return p;
  });
}

describe('tagihan bulanan', () => {
  it('booking diterima → satu tagihan per bulan; bulan 1 = sewa + deposit, jatuh tempo = batas bayar', async () => {
    const { id } = await acceptedBooking({ months: 3, deposit: 500_000 });
    const inv = await invoicesOf(id);
    expect(inv.map((i) => i.period_no)).toEqual([1, 2, 3]);
    expect(inv.map((i) => Number(i.amount))).toEqual([1_250_000, 750_000, 750_000]);
    expect(inv.map((i) => Number(i.deposit_amount))).toEqual([500_000, 0, 0]);
    expect(inv.every((i) => i.invoice_status === 'Unpaid')).toBe(true);
    const b = await db.selectFrom('booking').select(['date_initiation', 'payment_due_at']).where('booking_id', '=', id).executeTakeFirstOrThrow();
    const { rows } = await sql<{ due: string }>`select (${b.payment_due_at}::timestamptz at time zone 'Asia/Jakarta')::date::text as due`.execute(db);
    expect(String(inv[0]!.due_date)).toBe(rows[0]!.due);
    // Bulan 2 jatuh tempo di awal periodenya.
    expect(String(inv[1]!.due_date)).toBe(String(inv[1]!.period_start));
  });

  it('booking dibatalkan sebelum dibayar → tagihan Void', async () => {
    const { id, c } = await acceptedBooking();
    expect((await c.post(`/customer/bookings/${id}/cancel`, { reason: 'Tidak jadi pindah kota' })).status).toBe(200);
    expect((await invoicesOf(id)).every((i) => i.invoice_status === 'Void')).toBe(true);
  });

  it('bayar booking (simulasi) → hanya bulan 1 + deposit yang ditagih; booking Confirmed; tanpa komisi bila belum diatur', async () => {
    await setCommission(null);
    const { id, c } = await acceptedBooking({ months: 2, deposit: 300_000 });
    const res = await c.post(`/customer/bookings/${id}/payment/demo`);
    expect(res.status).toBe(201);
    expect(res.body.payment.total).toBe(1_050_000);
    const inv = await invoicesOf(id);
    expect(inv[0]!.invoice_status).toBe('Paid');
    expect(inv[0]!.payment_id).not.toBeNull();
    expect(inv[0]!.commission_rate).toBeNull();
    expect(inv[1]!.invoice_status).toBe('Unpaid');
    const b = await db.selectFrom('booking').select('booking_status').where('booking_id', '=', id).executeTakeFirstOrThrow();
    expect(b.booking_status).toBe('Confirmed');
  });

  it('bulan berikutnya dibayar setelah dikonfirmasi; komisi dibekukan dari pengaturan saat lunas (hanya atas sewa)', async () => {
    const { id, c, customer } = await acceptedBooking({ months: 3, deposit: 200_000 });
    expect((await c.post(`/customer/bookings/${id}/payment/demo`)).status).toBe(201);
    await setCommission(10);
    const p = await payNextInvoice(id, customer.id);
    expect(Number(p.payment_total)).toBe(750_000);
    const inv = await invoicesOf(id);
    expect(p.invoice_id).toBe(inv[1]!.invoice_id);
    expect(inv[1]!.invoice_status).toBe('Paid');
    expect(Number(inv[1]!.commission_rate)).toBe(10);
    expect(Number(inv[1]!.commission_amount)).toBe(75_000);
    expect(inv[0]!.commission_rate).toBeNull(); // bulan 1 lunas sebelum komisi diatur: tidak berubah
    await setCommission(null);
  });

  it('tagihan tidak bisa diubah nominalnya atau dihidupkan lagi setelah lunas', async () => {
    const { id, c } = await acceptedBooking({ months: 2 });
    await c.post(`/customer/bookings/${id}/payment/demo`);
    const [first] = await invoicesOf(id);
    await expect(withActor(SYSTEM, (trx) => trx.updateTable('rent_invoice').set({ rent_amount: 1 } as never).where('invoice_id', '=', first!.invoice_id).execute()))
      .rejects.toThrow(/tagihan/i);
    await expect(withActor(SYSTEM, (trx) => trx.updateTable('rent_invoice').set({ invoice_status: 'Unpaid' }).where('invoice_id', '=', first!.invoice_id).execute()))
      .rejects.toThrow(/tagihan/i);
  });

  it('booking lama (bayar penuh) dipecah menjadi tagihan bulanan yang jumlahnya sama dengan total', async () => {
    const { rows } = await sql<{ bad: number }>`
      select count(*)::int as bad from booking b
      where b.booking_status in ('Confirmed', 'Active', 'Completed')
        and exists (select 1 from payment p where p.booking_id = b.booking_id and p.payment_status = 'Paid' and p.provider = 'legacy')
        and (
          (select count(*) from rent_invoice i where i.booking_id = b.booking_id and i.invoice_status = 'Paid') <> b.rent_duration
          or (select coalesce(sum(i.rent_amount), 0) from rent_invoice i where i.booking_id = b.booking_id) <> b.total_price)`.execute(db);
    expect(rows[0]!.bad).toBe(0);
  });
});

describe('chat', () => {
  it('satu percakapan per kos dan penyewa; pemilik diisi dari kos', async () => {
    const { listingId } = await createApprovedListing(owner);
    const customer = await createCustomer();
    const create = () => withActor({ type: 'customer', id: customer.id }, (trx) =>
      trx.insertInto('conversation').values({ b_house_id: listingId, cust_id: customer.id } as never)
        .returning(['conversation_id', 'owner_id']).executeTakeFirstOrThrow());
    const conv = await create();
    expect(conv.owner_id).toBe(owner.id);
    await expect(create()).rejects.toThrow(/conversation_house_cust_uq/);
    await withActor({ type: 'owner', id: owner.id }, (trx) => trx.insertInto('chat_message').values({
      conversation_id: conv.conversation_id, sender_type: 'owner', sender_id: owner.id, body: 'Halo, kamar masih ada.',
    }).execute());
    const after = await db.selectFrom('conversation').select('last_message_at').where('conversation_id', '=', conv.conversation_id).executeTakeFirstOrThrow();
    expect(after.last_message_at).not.toBeNull();
  });
});
