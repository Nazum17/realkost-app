/**
 * Dasbor Super Admin: analitik platform, kelola akun pemilik/penyewa, transaksi, dan pengaturan komisi.
 * Moderator boleh melihat (kontak disamarkan) tetapi tidak boleh mengubah.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../src/db/database.js';
import {
  assertTestDatabase, cleanupFixtures, Client, createAdminFixture, createCustomer, createOwner, makeApp,
  memoryMailer, uniqueEmail,
} from '../helpers.js';
import { createApprovedListing } from '../listing-fixtures.js';

const app = makeApp();
let superAdmin: Client;
let moderator: Client;
let ownerId: string;
let listingId: string;

beforeAll(async () => {
  await assertTestDatabase();
  superAdmin = new Client(app);
  await superAdmin.signIn(await createAdminFixture('super_admin'));
  moderator = new Client(app);
  await moderator.signIn(await createAdminFixture('moderator'));
  const owner = await createOwner();
  ownerId = owner.id;
  listingId = (await createApprovedListing(owner, { price: 750_000, rooms: 2 })).listingId;
});

afterAll(async () => {
  // Komisi dikembalikan ke "belum diatur" agar tes lain tidak terpengaruh.
  await db.updateTable('platform_setting').set({ setting_value: 'null' }).where('setting_key', '=', 'commission_rate_percent').execute();
  await cleanupFixtures();
});

describe('analitik platform', () => {
  it('admin melihat ringkasan seluruh platform termasuk kos pemilik mana pun', async () => {
    for (const c of [superAdmin, moderator]) {
      const res = await c.get('/admin/analytics');
      expect(res.status).toBe(200);
      expect(res.body.money).toHaveProperty('collected');
      expect(res.body.rooms.total).toBeGreaterThanOrEqual(2);
      expect(res.body.monthly).toHaveLength(6);
      expect(res.body.properties).toContainEqual(expect.objectContaining({ id: listingId, ownerId }));
    }
  });
});

describe('kelola akun pemilik & penyewa', () => {
  it('super admin membuat akun penyewa tanpa password; undangan dikirim lewat email', async () => {
    const email = uniqueEmail('undangan');
    const res = await superAdmin.post('/admin/users/customer', { name: 'Penyewa Baru', email, phone: '081234567890' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'customer', name: 'Penyewa Baru', invitationPending: true });
    expect(memoryMailer.last(email, 'account_invite')).toBeTruthy();
    // Tidak bisa login dengan password apa pun sebelum undangan dipakai.
    const row = await db.selectFrom('customer').select(['cust_password', 'email_verified_at']).where('cust_id', '=', res.body.id).executeTakeFirstOrThrow();
    expect(row.cust_password).toMatch(/^\$argon2|^\$2[aby]\$|^scrypt/);
    expect(row.email_verified_at).toBeNull();
  });

  it('email ganda ditolak 409', async () => {
    const email = uniqueEmail('ganda');
    expect((await superAdmin.post('/admin/users/owner', { name: 'Pemilik Satu', email })).status).toBe(201);
    const dup = await superAdmin.post('/admin/users/customer', { name: 'Pemilik Dua', email });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('detail pemilik memuat kos dan ringkasan; moderator melihat kontak tersamar', async () => {
    const full = await superAdmin.get(`/admin/users/owner/${ownerId}`);
    expect(full.status).toBe(200);
    expect(full.body.user.email).toContain('@');
    expect(full.body.user.email).not.toContain('***');
    expect(full.body.listings).toEqual([expect.objectContaining({ id: listingId, rooms: 2 })]);
    const masked = await moderator.get(`/admin/users/owner/${ownerId}`);
    expect(masked.status).toBe(200);
    expect(masked.body.user.email).toContain('***');
    expect(masked.body.user.phone).toBeNull();
    expect((await superAdmin.get('/admin/users/owner/9999999999')).status).toBe(404);
  });

  it('super admin mengubah nama & nomor HP; moderator ditolak', async () => {
    const c = await createCustomer();
    const res = await superAdmin.patch(`/admin/users/customer/${c.id}`, { name: 'Nama Diperbaiki', phone: '081111222333' });
    expect(res.status).toBe(200);
    const row = await db.selectFrom('customer').select(['cust_name', 'cust_phone_num']).where('cust_id', '=', c.id).executeTakeFirstOrThrow();
    expect(row).toEqual({ cust_name: 'Nama Diperbaiki', cust_phone_num: '081111222333' });
    expect((await moderator.patch(`/admin/users/customer/${c.id}`, { name: 'Coba' })).status).toBe(403);
    expect((await superAdmin.patch(`/admin/users/customer/${c.id}`, {})).status).toBe(400);
  });

  it('hapus akun hanya untuk akun tanpa riwayat; yang punya kos/pesanan cukup dinonaktifkan', async () => {
    const fresh = await createCustomer();
    expect((await moderator.delete(`/admin/users/customer/${fresh.id}`)).status).toBe(403);
    const del = await superAdmin.delete(`/admin/users/customer/${fresh.id}`);
    expect(del.status).toBe(200);
    const row = await db.selectFrom('customer').select('deleted_at').where('cust_id', '=', fresh.id).executeTakeFirstOrThrow();
    expect(row.deleted_at).not.toBeNull();
    expect((await superAdmin.get(`/admin/users/customer/${fresh.id}`)).status).toBe(404);

    const busy = await superAdmin.delete(`/admin/users/owner/${ownerId}`);
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('HAS_HISTORY');
  });

  it('moderator tidak boleh membuat akun', async () => {
    expect((await moderator.post('/admin/users/owner', { name: 'X Y', email: uniqueEmail('mod') })).status).toBe(403);
  });
});

describe('transaksi', () => {
  it('daftar tagihan seluruh platform dengan saringan dan halaman', async () => {
    const res = await superAdmin.get('/admin/transactions?status=Paid&page=1');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1 });
    expect(typeof res.body.total).toBe('number');
    expect(res.body.totals).toHaveProperty('amount');
    for (const t of res.body.transactions) {
      expect(t.status).toBe('Paid');
      expect(t).toHaveProperty('owner.name');
      expect(t).toHaveProperty('tenant.name');
    }
    // Aktivitas terbaru di atas: tanggal lunas (atau jatuh tempo bila belum lunas) menurun.
    const activity = (t: { paidAt: string | null; dueDate: string }) => (t.paidAt ? t.paidAt.slice(0, 10) : t.dueDate);
    const dates = res.body.transactions.map(activity);
    expect(dates).toEqual([...dates].sort().reverse());
    expect((await moderator.get('/admin/transactions')).status).toBe(200);
    expect((await superAdmin.get('/admin/transactions?status=Bogus')).status).toBe(400);
  });
});

describe('pengaturan komisi', () => {
  it('awalnya belum diatur; hanya super admin yang bisa mengubah, batas 0–50', async () => {
    const start = await moderator.get('/admin/settings/commission');
    expect(start.status).toBe(200);
    expect(start.body).toMatchObject({ rate: null, configured: false });

    expect((await moderator.put('/admin/settings/commission', { rate: 5 })).status).toBe(403);
    expect((await superAdmin.put('/admin/settings/commission', { rate: 51 })).status).toBe(400);
    expect((await superAdmin.put('/admin/settings/commission', { rate: -1 })).status).toBe(400);
    expect((await superAdmin.put('/admin/settings/commission', { rate: 2.555 })).status).toBe(400);

    const set = await superAdmin.put('/admin/settings/commission', { rate: 7.5 });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ rate: 7.5, configured: true });
    expect((await superAdmin.get('/admin/settings/commission')).body.updatedBy).toBeTruthy();

    const reset = await superAdmin.put('/admin/settings/commission', { rate: null });
    expect(reset.body).toMatchObject({ rate: null, configured: false });
  });
});
