/**
 * Task 2 — tagihan penyewa, pembayaran bulanan (simulasi), dan dasbor penyewa.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { SYSTEM, withActor } from '../../src/db/actor.js';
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
  await cleanupFixtures();
});

async function acceptedBooking(months = 3, deposit = 400_000) {
  const { listingId, roomIds } = await createApprovedListing(owner, { price: 900_000 });
  await withActor(SYSTEM, (trx) => trx.updateTable('boardinghouse').set({ deposit_amount: deposit }).where('b_house_id', '=', listingId).execute());
  const customer = await createCustomer();
  const c = new Client(app);
  await c.signIn(customer);
  const res = await c.post('/customer/bookings', { roomId: roomIds[0], startDate: await dbDate(4), months });
  const id = res.body.booking.id as string;
  expect((await ownerClient.post(`/owner/bookings/${id}/accept`)).status).toBe(200);
  return { id, c, customer, listingId };
}

describe('tagihan penyewa', () => {
  it('daftar tagihan berisi bulan 1 (sewa + deposit) dan bulan berikutnya; hanya milik sendiri', async () => {
    const { id, c } = await acceptedBooking(3);
    const res = await c.get('/customer/invoices');
    expect(res.status).toBe(200);
    const mine = byPeriod(res.body.invoices, id) as [Inv, ...Inv[]];
    expect(mine.map((i: { period: number }) => i.period)).toEqual([1, 2, 3]);
    expect(mine[0]).toMatchObject({ rent: 900_000, deposit: 400_000, amount: 1_300_000, status: 'Unpaid', overdue: false });
    expect(mine[0].listing.name).toBeTruthy();

    const other = new Client(app);
    await other.signIn(await createCustomer());
    const theirs = await other.get('/customer/invoices');
    expect(theirs.body.invoices.some((i: { bookingId: string }) => i.bookingId === id)).toBe(false);
    // Membayar tagihan orang lain → 404.
    expect((await other.post(`/customer/invoices/${mine[0].id}/pay-demo`)).status).toBe(404);
  });

  it('bayar berurutan: bulan 1 mengonfirmasi booking, bulan 3 ditolak sebelum bulan 2, lalu bulan 2 lunas', async () => {
    const { id, c } = await acceptedBooking(3);
    const list = byPeriod((await c.get("/customer/invoices")).body.invoices, id);
    const [m1, m2, m3] = list as [Inv, Inv, Inv];
    const p1 = await c.post(`/customer/invoices/${m1.id}/pay-demo`);
    expect(p1.status).toBe(201);
    expect(p1.body.payment).toMatchObject({ status: 'Paid', total: 1_300_000, simulated: true });
    expect((await c.get(`/customer/bookings/${id}`)).body.booking.status).toBe('Confirmed');

    const early = await c.post(`/customer/invoices/${m3.id}/pay-demo`);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('PAY_EARLIER_FIRST');

    const p2 = await c.post(`/customer/invoices/${m2.id}/pay-demo`);
    expect(p2.status).toBe(201);
    expect(p2.body.payment.total).toBe(900_000);
    const after = byPeriod((await c.get("/customer/invoices")).body.invoices, id);
    expect(after.map((i: { status: string }) => i.status)).toEqual(['Paid', 'Paid', 'Unpaid']);
    // Membayar ulang tagihan yang sudah lunas → 409.
    const again = await c.post(`/customer/invoices/${m2.id}/pay-demo`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVOICE_CLOSED');
  });

  it('tagihan lewat jatuh tempo ditandai terlambat di dasbor', async () => {
    const { id, c } = await acceptedBooking(2);
    await c.post(`/customer/bookings/${id}/payment/demo`);
    // Mundurkan jatuh tempo bulan 2 (hanya kondisi waktu di tes).
    await withoutTriggers(async (trx) => {
      await trx.updateTable('rent_invoice').set({ due_date: await dbDate(-3) }).where('booking_id', '=', id).where('period_no', '=', 2).execute();
    });
    const inv = byPeriod((await c.get("/customer/invoices")).body.invoices, id);
    expect(inv[1]).toMatchObject({ status: 'Unpaid', overdue: true });

    const dash = await c.get('/customer/dashboard');
    expect(dash.status).toBe(200);
    expect(dash.body.invoices).toMatchObject({ paid: 1, unpaid: 1, overdue: 1, outstanding: 900_000 });
    expect(dash.body.nextInvoice).toMatchObject({ period: 2, overdue: true });
  });

  it('dasbor menampilkan sewa aktif dan kos pada data listing publik ada deposit', async () => {
    const { id, c, listingId } = await acceptedBooking(2, 250_000);
    await c.post(`/customer/bookings/${id}/payment/demo`);
    const dash = await c.get('/customer/dashboard');
    expect(dash.body.rental).toMatchObject({ bookingId: id, status: 'Confirmed', listing: { id: listingId } });
    const pub = await c.get(`/listings/${listingId}`);
    expect(pub.body.deposit).toBe(250_000);
  });
});

type Inv = { id: number; bookingId: string; period: number; status: string; listing: { name: string } };
function byPeriod(list: Inv[], bookingId: string): Inv[] {
  return list.filter((i) => i.bookingId === bookingId).sort((a, b) => a.period - b.period);
}
