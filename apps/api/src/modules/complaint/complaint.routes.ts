/** Router pengaduan: /customer/complaints, /owner/complaints, /admin/complaints. */
import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { currentAccount } from '../../middleware/auth.js';
import * as complaints from './complaint.service.js';

const complaintId = (req: Request) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) throw notFound('Pengaduan');
  return id.data;
};

// Cegah banjir pengaduan/tanggapan dari satu akun.
const writeLimit = rateLimit({
  windowMs: 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `${currentAccount(req).type}:${currentAccount(req).id}`,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan dalam satu menit. Tunggu sebentar.' } },
});

export function complaintRouter(side: complaints.Side) {
  const r = Router();
  r.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  r.get('/', async (req, res) => {
    res.json(await complaints.listComplaints(side, currentAccount(req).id, complaints.ListQuery.parse(req.query)));
  });

  if (side === 'customer') {
    r.post('/', writeLimit, async (req, res) => {
      const complaint = await complaints.createComplaint(currentAccount(req), complaints.CreateBody.parse(req.body));
      res.status(201).json({ complaint });
    });
  }

  r.get('/:id', async (req, res) => {
    res.json(await complaints.getComplaint(side, currentAccount(req).id, complaintId(req)));
  });

  r.post('/:id/updates', writeLimit, async (req, res) => {
    const body = complaints.UpdateBody[side].parse(req.body);
    res.status(201).json(await complaints.addUpdate(side, currentAccount(req), complaintId(req), body));
  });

  return r;
}
