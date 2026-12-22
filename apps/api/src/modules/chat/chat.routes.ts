/** Router chat untuk penyewa (/customer/conversations) dan pemilik (/owner/conversations). */
import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { currentAccount } from '../../middleware/auth.js';
import * as chat from './chat.service.js';

const convId = (req: Request) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) throw notFound('Percakapan');
  return id.data;
};

// Batas kirim pesan per pengguna (cegah spam); cukup longgar untuk percakapan biasa.
const sendLimit = rateLimit({
  windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `${currentAccount(req).type}:${currentAccount(req).id}`,
  message: { error: { code: 'TOO_MANY_MESSAGES', message: 'Terlalu banyak pesan dalam satu menit. Tunggu sebentar.' } },
});

export function chatRouter(side: chat.Side) {
  const r = Router();
  r.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  r.get('/', async (req, res) => {
    res.json({ conversations: await chat.listConversations(side, currentAccount(req).id) });
  });

  if (side === 'customer') {
    // Membuka (atau membuat) percakapan dengan pemilik kos.
    r.post('/', async (req, res) => {
      const { listingId } = chat.StartBody.parse(req.body);
      res.json({ conversation: await chat.startConversation(currentAccount(req), listingId) });
    });
  }

  r.get('/:id/messages', async (req, res) => {
    const { after } = chat.MessagesQuery.parse(req.query);
    res.json({ messages: await chat.listMessages(side, currentAccount(req).id, convId(req), after) });
  });

  r.post('/:id/messages', sendLimit, async (req, res) => {
    const { body } = chat.MessageBody.parse(req.body);
    res.status(201).json({ message: await chat.sendMessage(side, currentAccount(req), convId(req), body) });
  });

  r.post('/:id/read', async (req, res) => {
    await chat.markRead(side, currentAccount(req), convId(req));
    res.json({ ok: true });
  });
  return r;
}
