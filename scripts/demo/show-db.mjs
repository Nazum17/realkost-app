#!/usr/bin/env node
/**
 * Tampilkan isi tabel PostgreSQL per langkah demo (BACA-SAJA: transaksi read only). Tidak mencetak URL/kredensial.
 *
 *   node scripts/demo/show-db.mjs <bagian> [--production | --preview]
 *
 * bagian: kos | kamar | booking | riwayat | bayar | ulasan | bentrok | query | semua
 * Default: database lokal realkost_demo (URL dari apps/api/.env, nama database diganti).
 * --production: database produksi lewat role aplikasi (URL di realkost-secrets/neon.generated.env), transaksi read only.
 * --preview: cabang Neon "preview" (URL di realkost-secrets/neon.preview.env).
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pg = createRequire(path.join(root, 'apps/api/package.json'))('pg');
const readEnv = (f) => Object.fromEntries(readFileSync(f, 'utf8').split(/\r?\n/).map((l) => /^\s*([A-Z_]+)\s*=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim()]));

const PREVIEW = process.argv.includes('--preview');
const PRODUCTION = process.argv.includes('--production');
const part = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'semua';
let conn;
if (PRODUCTION) {
  conn = readEnv(path.join(homedir(), 'realkost-secrets/neon.generated.env')).RENDER_DATABASE_URL;
} else if (PREVIEW) {
  conn = readEnv(path.join(homedir(), 'realkost-secrets/neon.preview.env')).PREVIEW_OWNER_URL;
} else {
  const u = new URL(readEnv(path.join(root, 'apps/api/.env')).DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('apps/api/.env bukan database lokal');
  u.pathname = '/realkost_demo';
  conn = u.toString();
}

const Q = {
  kos: ['Kos milik O003 (Bandung)', `select b_house_id, place_name, city, district, listing_status from boardinghouse where owner_id = '003' order by b_house_id`],
  kamar: ['Harga kamar sekarang vs harga yang disepakati di booking', `select r.room_id, r.room_number, r.monthly_price harga_kamar_sekarang,
      (select string_agg(b.booking_id || ':' || b.price_per_month, ', ' order by b.booking_id) from booking b where b.room_id = r.room_id) harga_di_booking
    from room r where r.b_house_id = '004' order by r.room_id`],
  booking: ['Booking kamar kos 004 (terbaru di atas)', `select b.booking_id, b.cust_id, b.room_id, b.booking_status, b.date_initiation::text mulai, b.end_date::text selesai,
      b.price_per_month, b.total_price, b.payment_due_at
    from booking b join room r on r.room_id = b.room_id where r.b_house_id = '004' order by b.booking_id desc limit 6`],
  riwayat: ['Riwayat status (dicatat trigger) untuk booking terbaru', `select e.booking_id, e.from_status, e.to_status, e.actor_type, e.created_at from booking_event e
    where e.booking_id = (select max(booking_id) from booking) order by e.event_id`],
  bayar: ['Pembayaran terbaru', `select payment_id, booking_id, provider, payment_status, payment_total, paid_at from payment order by payment_id desc limit 4`],
  ulasan: ['Ulasan kos 004', `select review_id, booking_id, cust_id, rating, comment, review_status from customerreview where b_house_id = '004' order by review_id`],
  bentrok: ['Constraint pencegah double-booking', `select conname, pg_get_constraintdef(oid) definisi from pg_constraint where conname = 'booking_no_overlap'`],
  query: ['Query analitis (CTE + JOIN + agregat + window + subquery): pendapatan & rating kos di Bandung', `with paid as (
        select b.booking_id, r.b_house_id, p.payment_total from booking b join room r on r.room_id = b.room_id
        join payment p on p.booking_id = b.booking_id and p.payment_status = 'Paid')
      select h.b_house_id, h.place_name, count(distinct paid.booking_id) booking_lunas, coalesce(sum(paid.payment_total),0) pendapatan,
        (select round(avg(cr.rating)::numeric, 2) from customerreview cr where cr.b_house_id = h.b_house_id and cr.review_status = 'published') rating,
        rank() over (order by coalesce(sum(paid.payment_total),0) desc) peringkat
      from boardinghouse h left join paid on paid.b_house_id = h.b_house_id
      where h.city = 'Bandung' group by h.b_house_id, h.place_name order by peringkat`],
};
const parts = part === 'semua' ? Object.keys(Q) : [part];
if (!parts.every((p) => Q[p])) { console.error(`bagian tidak dikenal. Pilihan: ${Object.keys(Q).join(' | ')} | semua`); process.exit(1); }

const cell = (v) => (v instanceof Date ? `${v.toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' })} WIB` : String(v ?? '∅'));
const client = new pg.Client({ connectionString: conn });
await client.connect();
try {
  await client.query('begin transaction read only');
  console.log(`Database: ${PRODUCTION ? 'Neon PRODUKSI' : PREVIEW ? 'Neon cabang preview' : 'realkost_demo (lokal)'} — baca-saja\n`);
  for (const p of parts) {
    const [title, sql] = Q[p];
    const { rows } = await client.query(sql);
    console.log(`== ${title}`);
    if (!rows.length) { console.log('  (0 baris)\n'); continue; }
    const cols = Object.keys(rows[0]);
    // Nilai yang terlalu panjang untuk tabel (mis. definisi constraint) ditampilkan per baris seperti \x di psql, dibungkus 100 karakter.
    if (rows.some((r) => cols.some((c) => cell(r[c]).length > 110))) {
      const kw = Math.max(...cols.map((c) => c.length));
      rows.forEach((r, i) => {
        console.log(`  -[ baris ${i + 1} ]`);
        for (const c of cols) {
          const lines = cell(r[c]).match(/.{1,100}(\s|$)|.{1,100}/g) ?? [''];
          lines.forEach((l, j) => console.log(`  ${(j ? '' : c).padEnd(kw)} | ${l.trimEnd()}`));
        }
      });
      console.log('');
      continue;
    }
    const w =cols.map((c) => Math.min(110, Math.max(c.length, ...rows.map((r) => cell(r[c]).length))));
    console.log(`  ${cols.map((c, i) => c.padEnd(w[i])).join(' | ')}`);
    console.log(`  ${w.map((n) => '-'.repeat(n)).join('-+-')}`);
    for (const r of rows) console.log(`  ${cols.map((c, i) => cell(r[c]).padEnd(w[i]).slice(0, w[i])).join(' | ')}`);
    console.log('');
  }
  await client.query('rollback');
} finally {
  await client.end();
}
