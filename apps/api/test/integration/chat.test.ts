/**
 * Task 3 — chat penyewa ↔ pemilik (termasuk akses lintas pengguna).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTestDatabase, cleanupFixtures, Client, createCustomer, createOwner, makeApp, type Fixture } from '../helpers.js';
import { createApprovedListing } from '../listing-fixtures.js';

const app = makeApp();
let owner: Fixture;
let ownerClient: Client;
let otherOwnerClient: Client;

beforeAll(async () => {
  await assertTestDatabase();
  owner = await createOwner();
  ownerClient = new Client(app);
  await ownerClient.signIn(owner);
  otherOwnerClient = new Client(app);
  await otherOwnerClient.signIn(await createOwner());
});
afterAll(async () => {
  await cleanupFixtures();
});

describe('chat', () => {
  it('penyewa memulai percakapan (sekali per kos); pesan dua arah; jumlah belum dibaca', async () => {
    const { listingId } = await createApprovedListing(owner);
    const customer = await createCustomer();
    const c = new Client(app);
    await c.signIn(customer);
    const first = await c.post('/customer/conversations', { listingId });
    expect(first.status).toBe(200);
    const again = await c.post('/customer/conversations', { listingId });
    expect(again.body.conversation.id).toBe(first.body.conversation.id);
    const id = first.body.conversation.id as number;

    expect((await c.post(`/customer/conversations/${id}/messages`, { body: 'Halo, kamar masih ada?' })).status).toBe(201);
    const inbox = await ownerClient.get('/owner/conversations');
    const row = inbox.body.conversations.find((x: { id: number }) => x.id === id);
    expect(row).toMatchObject({ unread: 1, listing: { id: listingId } });
    expect(row.lastMessage.body).toBe('Halo, kamar masih ada?');

    const msgs = await ownerClient.get(`/owner/conversations/${id}/messages`);
    expect(msgs.body.messages).toHaveLength(1);
    expect((await ownerClient.post(`/owner/conversations/${id}/read`)).status).toBe(200);
    expect((await ownerClient.get('/owner/conversations')).body.conversations.find((x: { id: number }) => x.id === id).unread).toBe(0);

    await ownerClient.post(`/owner/conversations/${id}/messages`, { body: 'Masih, silakan survei.' });
    const after = await c.get(`/customer/conversations/${id}/messages?after=${msgs.body.messages[0].id}`);
    expect(after.body.messages.map((m: { body: string; mine: boolean }) => [m.body, m.mine])).toEqual([['Masih, silakan survei.', false]]);
    expect((await c.get('/customer/dashboard')).body.unreadMessages).toBe(1);
  });

  it('orang lain tidak bisa membaca atau mengirim ke percakapan', async () => {
    const { listingId } = await createApprovedListing(owner);
    const c = new Client(app);
    await c.signIn(await createCustomer());
    const id = (await c.post('/customer/conversations', { listingId })).body.conversation.id;
    const stranger = new Client(app);
    await stranger.signIn(await createCustomer());
    expect((await stranger.get(`/customer/conversations/${id}/messages`)).status).toBe(404);
    expect((await stranger.post(`/customer/conversations/${id}/messages`, { body: 'halo' })).status).toBe(404);
    expect((await otherOwnerClient.get(`/owner/conversations/${id}/messages`)).status).toBe(404);
    expect((await c.post(`/customer/conversations/${id}/messages`, { body: '   ' })).status).toBe(400);
    expect((await c.post('/customer/conversations', { listingId: '9999999999' })).status).toBe(404);
  });
});
