import { Router } from 'express';
import { CompareQuerySchema, ListingIdSchema, ListingQuerySchema, parseNear } from './listings.schema.js';
import { compareListings, getListing, listListings } from './listings.service.js';

export const listingsRouter = Router();

// GET /api/v1/listings?city=Malang&type=Putri&maxPrice=1500000&available=true&facilities=001,003
listingsRouter.get('/', async (req, res) => {
  const query = ListingQuerySchema.parse(req.query);
  // Hasil bergantung pada lokasi penyewa: jangan pernah di-cache bersama.
  res.vary('X-RealKost-Near');
  res.set('Cache-Control', 'no-store');
  res.json(await listListings(query, parseNear(req.get('x-realkost-near'))));
});

// GET /api/v1/listings/compare?ids=001,004 — didaftarkan sebelum /:id ('compare' lolos regex ID).
listingsRouter.get('/compare', async (req, res) => {
  const { ids } = CompareQuerySchema.parse(req.query);
  res.json(await compareListings(ids));
});

// GET /api/v1/listings/:id
listingsRouter.get('/:id', async (req, res) => {
  const { id } = ListingIdSchema.parse(req.params);
  res.json(await getListing(id));
});
