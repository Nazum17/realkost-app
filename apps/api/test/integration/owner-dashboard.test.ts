/**
 * Task 4a — dasbor pemilik: analitik keuangan & okupansi, penghuni, dan tagihan.
 * Semua angka harus sama dengan agregat SQL langsung atas data milik pemilik itu.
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
let bookingA: string;
let bookingB: string;
let listingId: string;

beforeAll(async () => {
  await assertTestDatabase();
  env.PAYMENT_MODE = 'demo';
  owner = await createOwner();
  ownerClient = new Client(app);
  await ownerClient.signIn(owner);

  const l = await createApprovedListing(owner, { price: 900_000, rooms: 3 });
  listingId = l.listingId;
  await withActor(SYSTEM, (trx) => trx.updateTable('boardinghouse').set({ deposit_amount: 400_000 }).where('b_house_id', '=', listingId).execute());

  // A: 3 bulan, diterima, bulan 1 dibayar (sewa 900rb + deposit 400rb).
  const a = new Client(app);
  await a.signIn(await createCustomer({ label: 'penyewa-a' }));
  bookingA = (await a.post('/customer/bookings', { roomId: l.roomIds[0], startDate: await dbDate(5), months: 3 })).body.booking.id;
  expect((await ownerClient.post(`/owner/bookings/${bookingA}/accept`)).status).toBe(200);
  const invA = (await a.get('/customer/invoices')).body.invoices.filter((i: { bookingId: string }) => i.bookingId === bookingA);
  const m1 = invA.find((i: { period: number }) => i.period === 1);
  expect((await a.post(`/customer/invoices/${m1.id}/pay-demo`)).status).toBe(201);

  // B: 2 bulan, diterima, belum dibayar; bulan 1 dibuat lewat jatuh tempo.
  const b = new Client(app);
  await b.signIn(await createCustomer({ label: 'penyewa-b' }));
  bookingB = (await b.post('/customer/bookings', { roomId: l.roomIds[1], startDate: await dbDate(6), months: 2 })).body.booking.id;
  expect((await ownerClient.post(`/owner/bookings/${bookingB}/accept`)).status).toBe(200);
  const overdueDate = await dbDate(-3);
  await withoutTriggers(async (trx) => {
    await trx.updateTable('rent_invoice').set({ due_date: overdueDate }).where('booking_id', '=', bookingB).where('period_no', '=', 1).execute();
  });

  // Kamar ketiga sedang diperbaiki.
  await withActor(SYSTEM, (trx) => trx.updateTable('room').set({ room_status: 'Unavailable' }).where('room_id', '=', l.roomIds[2]!).execute());
});

afterAll(async () => {
  env.PAYMENT_MODE = originalMode;
  await cleanupFixtures();
});

describe('analitik pemilik', () => {
  it('tren bulanan: tagihan per bulan jatuh tempo beserta bagian yang sudah lunas', async () => {
    const from = await dbDate(-10);
    const to = await dbDate(120);
    const res = await ownerClient.get(`/owner/analytics?from=${from}&to=${to}`);
    expect(res.status).toBe(200);
    const rows = await db.selectFrom('rent_invoice as i')
      .innerJoin('booking as b', 'b.booking_id', 'i.booking_id')
      .innerJoin('room as r', 'r.room_id', 'b.room_id')
      .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
      .where('h.owner_id', '=', owner.id).where('i.invoice_status', '<>', 'Void')
      .where('i.due_date', '>=', from).where('i.due_date', '<=', to)
      .select(['i.amount', 'i.invoice_status']).execute();
    const sum = (k: 'billed' | 'settled') => res.body.monthly.reduce((n: number, m: Record<string, number>) => n + (m[k] ?? 0), 0);
    expect(sum('billed')).toBe(rows.reduce((n, r) => n + Number(r.amount), 0));
    expect(sum('settled')).toBe(rows.filter((r) => r.invoice_status === 'Paid').reduce((n, r) => n + Number(r.amount), 0));
    expect(sum('settled')).toBe(1_300_000);
  });

  it('uang masuk, komisi, piutang, dan okupansi sama dengan data tagihan', async () => {
    const res = await ownerClient.get('/owner/analytics');
    expect(res.status).toBe(200);
    const { money, receivables, rooms, monthly, properties } = res.body;

    // Agregat langsung dari database untuk pemilik ini.
    const direct = await db.selectFrom('rent_invoice as i')
      .innerJoin('booking as b', 'b.booking_id', 'i.booking_id')
      .innerJoin('room as r', 'r.room_id', 'b.room_id')
      .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
      .where('h.owner_id', '=', owner.id).where('i.invoice_status', '=', 'Paid')
      .select([
        sql<number>`coalesce(sum(i.amount), 0)`.as('collected'),
        sql<number>`coalesce(sum(i.rent_amount), 0)`.as('gross'),
        sql<number>`coalesce(sum(i.commission_amount), 0)`.as('commission'),
      ]).executeTakeFirstOrThrow();

    expect(money).toMatchObject({ collected: 1_300_000, gross: 900_000, deposits: 400_000 });
    expect(money.collected).toBe(Number(direct.collected));
    expect(money.commission).toBe(Number(direct.commission));
    expect(money.net).toBe(money.gross - money.commission);
    expect(typeof money.commissionConfigured).toBe('boolean');

    expect(receivables.overdue).toEqual({ count: 1, amount: 1_300_000 });
    expect(receivables.unpaid).toEqual({ count: 3, amount: 2_700_000 });

    expect(rooms).toMatchObject({ total: 3, occupied: 0, booked: 2, maintenance: 1, available: 0 });
    expect(rooms.occupancyRate).toBe(0);

    expect(monthly).toHaveLength(6);
    expect(monthly.at(-1).collected).toBe(1_300_000);
    expect(monthly.at(-1).bookings).toBe(2);
    expect(properties).toEqual([expect.objectContaining({ id: listingId, rooms: 3, collected: 1_300_000, outstanding: 4_000_000 })]);
  });

  it('rentang tanggal tidak valid ditolak', async () => {
    expect((await ownerClient.get('/owner/analytics?from=2026-13-01')).status).toBe(400);
    expect((await ownerClient.get('/owner/analytics?from=2026-12-01&to=2026-01-01')).status).toBe(400);
  });

  it('pemilik lain tidak melihat angka pemilik ini', async () => {
    const other = new Client(app);
    await other.signIn(await createOwner());
    const res = await other.get('/owner/analytics');
    expect(res.body.money.collected).toBe(0);
    expect(res.body.rooms.total).toBe(0);
  });
});

describe('penghuni dan tagihan pemilik', () => {
  it('daftar penghuni berisi ringkasan tagihan per booking', async () => {
    const res = await ownerClient.get('/owner/tenants');
    expect(res.status).toBe(200);
    const a = res.body.tenants.find((t: { bookingId: string }) => t.bookingId === bookingA);
    const b = res.body.tenants.find((t: { bookingId: string }) => t.bookingId === bookingB);
    expect(a).toMatchObject({ status: 'Confirmed', invoices: { paid: 1, unpaid: 2, overdue: 0 }, outstanding: 1_800_000 });
    expect(a.tenant.name).toBeTruthy();
    expect(b).toMatchObject({ status: 'AwaitingPayment', invoices: { paid: 0, unpaid: 2, overdue: 1 } });
  });

  it('tagihan pemilik bisa disaring dan memuat komisi; pemilik lain tidak melihatnya', async () => {
    const overdue = await ownerClient.get('/owner/invoices?status=overdue');
    expect(overdue.status).toBe(200);
    expect(overdue.body.invoices).toHaveLength(1);
    expect(overdue.body.invoices[0]).toMatchObject({ bookingId: bookingB, period: 1, overdue: true });
    expect(overdue.body.invoices[0].tenant.name).toBeTruthy();

    const paid = await ownerClient.get(`/owner/invoices?status=Paid&listingId=${listingId}`);
    expect(paid.body.invoices).toHaveLength(1);
    expect(paid.body.invoices[0]).toHaveProperty('commission');

    const other = new Client(app);
    await other.signIn(await createOwner());
    expect((await other.get('/owner/invoices')).body.invoices).toHaveLength(0);
    expect((await other.get('/owner/tenants')).body.tenants).toHaveLength(0);
  });
});
