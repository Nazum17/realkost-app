/**
 * RBAC untuk 4 peran, IDOR pada data booking, akses tanpa login, penangguhan akun,
 * fitur admin per peran, dan penjaga Super Admin terakhir di database.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import request from 'supertest';
import { db } from '../../src/db/database.js';
import {
  assertTestDatabase, cleanupFixtures, Client, createAdminFixture, createCustomer, createOwner, makeApp, uniqueEmail,

  CLEAN_PROFILE,
} from '../helpers.js';

beforeAll(assertTestDatabase);
afterAll(cleanupFixtures);

type Role = 'anon' | 'customer' | 'owner' | 'moderator' | 'super_admin';

async function clientAs(role: Role): Promise<Client> {
  const c = new Client();
  if (role === 'anon') return c;
  const f = role === 'customer' ? await createCustomer()
    : role === 'owner' ? await createOwner()
    : await createAdminFixture(role);
  await c.signIn(f);
  return c;
}

/** Status yang diharapkan per peran untuk endpoint GET. */
const MATRIX: { path: string; allowed: Role[] }[] = [
  { path: '/account/profile', allowed: ['customer', 'owner', 'moderator', 'super_admin'] },
  { path: '/account/sessions', allowed: ['customer', 'owner', 'moderator', 'super_admin'] },
  { path: '/customer/bookings', allowed: ['customer'] },
  { path: '/owner/summary', allowed: ['owner'] },
  { path: '/owner/properties', allowed: ['owner'] },
  { path: '/owner/bookings', allowed: ['owner'] },
  { path: '/admin/stats', allowed: ['moderator', 'super_admin'] },
  { path: '/admin/users?type=customer', allowed: ['moderator', 'super_admin'] },
  { path: '/admin/admins', allowed: ['super_admin'] },
];

describe('matriks akses per peran (ditegakkan di backend)', () => {
  const roles: Role[] = ['anon', 'customer', 'owner', 'moderator', 'super_admin'];
  const clients = new Map<Role, Client>();
  beforeAll(async () => {
    for (const r of roles) clients.set(r, await clientAs(r));
  });

  for (const { path, allowed } of MATRIX) {
    it(`GET ${path}`, async () => {
      for (const r of roles) {
        const res = await clients.get(r)!.get(path);
        const expected = allowed.includes(r) ? 200 : r === 'anon' ? 401 : 403;
        expect(res.status, `${r} → ${path}`).toBe(expected);
      }
    });
  }

  it('aksi tulis khusus Super Admin ditolak untuk moderator, owner, customer', async () => {
    const target = await createCustomer();
    for (const r of ['customer', 'owner', 'moderator'] as const) {
      const c = clients.get(r)!;
      const s = await c.patch(`/admin/users/customer/${target.id}/status`, { status: 'Suspended', reason: 'Percobaan tanpa izin' });
      expect(s.status, r).toBe(403);
      const a = await c.post('/admin/admins', { email: uniqueEmail('esc'), name: 'Eskalasi', role: 'super_admin' });
      expect(a.status, r).toBe(403);
    }
    const row = await db.selectFrom('customer').select('account_status').where('cust_id', '=', target.id).executeTakeFirstOrThrow();
    expect(row.account_status).toBe('Active');
  });

  it('tanpa login: semua endpoint pribadi 401', async () => {
    const anon = new Client();
    for (const p of ['/auth/me', '/account/profile', '/customer/bookings/001', '/owner/bookings/001', '/admin/users']) {
      expect((await anon.get(p)).status, p).toBe(401);
    }
    expect((await anon.post('/auth/logout')).status).toBe(401);
  });

  it('peran tidak bisa dinaikkan lewat ubah profil', async () => {
    const c = clients.get('customer')!;
    const res = await c.patch('/account/profile', { role: 'super_admin' });
    expect(res.status).toBe(400);
    const res2 = await c.patch('/account/profile', { type: 'admin' });
    expect(res2.status).toBe(400);
  });
});

// Memakai booking & akun dummy lama hasil seed (tidak ada di database bersih). IDOR booking untuk data baru
// juga diuji di booking.test.ts.
describe.skipIf(CLEAN_PROFILE)('IDOR data booking', () => {
  let booking: { booking_id: string; cust_email: string; owner_email: string };

  beforeAll(async () => {
    booking = await db.selectFrom('booking as b')
      .innerJoin('customer as c', 'c.cust_id', 'b.cust_id')
      .innerJoin('room as r', 'r.room_id', 'b.room_id')
      .innerJoin('boardinghouse as h', 'h.b_house_id', 'r.b_house_id')
      .innerJoin('owner as o', 'o.owner_id', 'h.owner_id')
      .select(['b.booking_id', 'c.cust_email', 'o.owner_email'])
      .orderBy('b.booking_id').executeTakeFirstOrThrow();
  });

  const loginDummy = async (email: string) => {
    const c = new Client();
    const res = await c.login(email, process.env.SEED_DEV_PASSWORD!);
    expect(res.status, `login dummy ${email}`).toBe(200);
    return c;
  };

  it('customer pemilik booking bisa melihatnya; customer lain mendapat 404', async () => {
    const owner = await loginDummy(booking.cust_email);
    const mine = await owner.get(`/customer/bookings/${booking.booking_id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.booking.id ?? mine.body.booking.bookingId).toBe(booking.booking_id);

    const other = await clientAs('customer');
    expect((await other.get(`/customer/bookings/${booking.booking_id}`)).status).toBe(404);
    const list = await other.get('/customer/bookings');
    expect(list.body.bookings).toEqual([]);
  });

  it('owner kos bisa melihat booking di kosnya; owner lain mendapat 404', async () => {
    const o = await loginDummy(booking.owner_email);
    expect((await o.get(`/owner/bookings/${booking.booking_id}`)).status).toBe(200);

    const other = await clientAs('owner');
    expect((await other.get(`/owner/bookings/${booking.booking_id}`)).status).toBe(404);
    const summary = await other.get('/owner/summary');
    expect(summary.body.summary).toMatchObject({ properties: 0, rooms: 0, pendingBookings: 0 });
    expect((await other.get('/owner/properties')).body.properties).toEqual([]);
  });

  it('customer tidak bisa melihat booking lewat endpoint owner (dan sebaliknya)', async () => {
    const cust = await loginDummy(booking.cust_email);
    expect((await cust.get(`/owner/bookings/${booking.booking_id}`)).status).toBe(403);
    const own = await loginDummy(booking.owner_email);
    expect((await own.get(`/customer/bookings/${booking.booking_id}`)).status).toBe(403);
  });

  it('parameter ID aneh tidak menyebabkan error server', async () => {
    const c = await clientAs('customer');
    for (const id of ["1'%20or%20'1'='1", '..%2F..%2Fadmin', '9'.repeat(30)]) {
      expect((await c.get(`/customer/bookings/${id}`)).status).toBe(404);
    }
  });
});

describe('fitur admin', () => {
  it('moderator melihat email disamarkan dan tanpa nomor HP; super admin melihat lengkap', async () => {
    const target = await createCustomer({ label: 'visible' });
    const q = `/admin/users?type=customer&q=${encodeURIComponent(target.email)}`;
    const mod = await (await clientAs('moderator')).get(q);
    expect(mod.status).toBe(200);
    expect(mod.body.users[0].email).toMatch(/^vi\*\*\*@/);
    expect(mod.body.users[0].phone).toBeNull();
    const sup = await (await clientAs('super_admin')).get(q);
    expect(sup.body.users[0].email).toBe(target.email);
    expect(sup.body.users[0].phone).toBe('081200000001');
  });

  it('super admin menangguhkan akun → sesi akun itu langsung dicabut & login ditolak; lalu diaktifkan lagi', async () => {
    const target = await createCustomer();
    const victim = new Client();
    await victim.signIn(target);
    const sup = await clientAs('super_admin');

    const noReason = await sup.patch(`/admin/users/customer/${target.id}/status`, { status: 'Suspended' });
    expect(noReason.status).toBe(400);

    const res = await sup.patch(`/admin/users/customer/${target.id}/status`, { status: 'Suspended', reason: 'Laporan penipuan berulang' });
    expect(res.status).toBe(200);
    expect((await victim.get('/auth/me')).status).toBe(401);
    const login = await new Client().login(target.email);
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_SUSPENDED');

    expect((await sup.patch(`/admin/users/customer/${target.id}/status`, { status: 'Active' })).status).toBe(200);
    expect((await new Client().login(target.email)).status).toBe(200);
  });

  it('penangguhan langsung di database juga memutus sesi di request berikutnya', async () => {
    const target = await createOwner();
    const c = new Client();
    await c.signIn(target);
    await db.updateTable('owner').set({ account_status: 'Suspended', suspended_at: new Date(), suspension_reason: 'uji' })
      .where('owner_id', '=', target.id).execute();
    expect((await c.get('/owner/summary')).status).toBe(401);
  });

  it('super admin mengelola admin: buat, email terpakai 409, ubah peran mencabut sesi, tidak bisa ubah diri sendiri', async () => {
    const supFx = await createAdminFixture('super_admin');
    const sup = new Client();
    await sup.signIn(supFx);

    const taken = await createCustomer();
    expect((await sup.post('/admin/admins', { email: taken.email, name: 'Dobel', role: 'moderator' })).status).toBe(409);

    const modFx = await createAdminFixture('moderator');
    const mod = new Client();
    await mod.signIn(modFx);
    const promote = await sup.patch(`/admin/admins/${modFx.id}`, { role: 'super_admin' });
    expect(promote.status).toBe(200);
    // Sesi lama dicabut agar hak baru berlaku lewat login ulang.
    expect((await mod.get('/admin/stats')).status).toBe(401);

    const self = await sup.patch(`/admin/admins/${supFx.id}`, { role: 'moderator' });
    expect(self.status).toBe(409);
    expect(self.body.error.code).toBe('SELF_CHANGE');

    const list = await sup.get('/admin/admins');
    expect(list.body.admins.find((a: { id: string }) => a.id === modFx.id).role).toBe('super_admin');
  });

  it('DATABASE: Super Admin aktif terakhir tidak bisa diturunkan, ditangguhkan, atau dihapus', async () => {
    for (const stmt of [
      sql`update admin set admin_role = 'moderator' where admin_role = 'super_admin'`,
      sql`update admin set account_status = 'Suspended', suspended_at = now() where admin_role = 'super_admin'`,
      sql`delete from admin where admin_role = 'super_admin'`,
    ]) {
      const err = await db.transaction().execute(async (trx) => {
        await stmt.execute(trx);
        throw new Error('seharusnya ditolak trigger');
      }).catch((e: { code?: string }) => e);
      expect((err as { code?: string }).code).toBe('P0001');
    }
    const { rows } = await sql<{ n: number }>`select count(*) n from admin where admin_role = 'super_admin' and account_status = 'Active' and deleted_at is null`.execute(db);
    expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(1);
  });
});

describe('header keamanan', () => {
  it('helmet aktif dan x-powered-by disembunyikan', async () => {
    const res = await request(makeApp()).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
  });
});

