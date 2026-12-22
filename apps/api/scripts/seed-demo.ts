/**
 * Data DEMO RealKost = dataset sintetis tugas Database Technology (database/demo-data.mjs),
 * diimpor ke skema APLIKASI. Website lalu menampilkan data yang sama dengan yang dianalisis di laporan
 * (UNF → 3NF → ERD → DDL/DML), sehingga keterhubungan dataset–skema–website dapat ditunjukkan langsung.
 *
 *   node --import tsx scripts/seed-demo.ts            (DATABASE_URL = database demo yang KOSONG dari akun)
 *
 * Pemetaan ID 1:1: O001 → owner_id '001', C001 → cust_id '001', H001 → b_house_id '001', R001 → room_id '001',
 * B001 → booking_id '001', P001 → payment_id '001', F001 → facility_id '001'.
 *
 * Pengaman:
 *  - Target lokal hanya realkost_demo / realkost_demo_check. Target jarak jauh (cabang Neon) hanya bila
 *    --remote DAN DEMO_SEED_REMOTE_HOST sama persis dengan host tujuan; host produksi ditolak, KECUALI:
 *  - --production (disetujui pemilik proyek 14-12-2026): host = endpoint produksi, database "realkost", dan
 *    DEMO_SEED_CONFIRM_PRODUCTION = id endpoint produksi. Di produksi admin demo berperan MODERATOR (Super Admin
 *    terpisah, dibuat lewat undangan admin:create).
 *  - --leave-review-open=B003 (boleh berulang): ulasan dataset tambahan yang tidak diimpor, untuk diverifikasi lewat website.
 *  - Database harus belum berisi akun/booking (tidak menimpa data apa pun).
 *  - Semua email memakai domain contoh (@example.com, RFC 2606) → tidak ada email terkirim ke orang sungguhan.
 *  - Password demo TIDAK ada di kode: dibaca dari DEMO_PASSWORD atau dari ~/realkost-secrets/demo.env; bila belum
 *    ada, dibuat acak dan disimpan di file itu (di luar repo). Tidak pernah dicetak.
 *
 * Impor riwayat: trigger ALUR KERJA booking/payment/ulasan menolak tanggal lampau (booking baru harus Pending dan
 * mulai ≥ hari ini). Riwayat dataset (booking 2025–2026 yang sudah Completed, dsb.) karena itu dimasukkan dengan
 * trigger pengguna tabel tersebut dinonaktifkan SEMENTARA di dalam satu transaksi. PK, FK, NOT NULL, UNIQUE,
 * CHECK, dan EXCLUDE (anti double-booking) tetap aktif dan diperiksa DBMS untuk setiap baris. Trigger
 * diaktifkan kembali sebelum commit. Setelah impor, realkost_advance_bookings() dijalankan seperti penjadwal biasa.
 *
 * Ulasan booking B008 sengaja TIDAK diimpor: ulasan itu ditulis langsung lewat website saat demo.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { hashPassword } from '../src/lib/password.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const LOCAL_TARGETS = new Set(['realkost_demo', 'realkost_demo_check']);
const SECRETS_DIR = path.join(homedir(), 'realkost-secrets');
const DEMO_ENV_FILE = process.env.DEMO_ENV_FILE ?? path.join(SECRETS_DIR, 'demo.env');
export const REVIEW_LEFT_FOR_LIVE_DEMO = 'B008';
export const DEMO_ADMIN = { email: 'admin.demo@example.com', name: 'Admin Demo RealKost' };

function fail(msg: string): never {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

function readEnvFile(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/)
    .filter((l) => l.trim() && !l.trim().startsWith('#') && l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
}

function demoPassword(): string {
  const fromEnv = process.env.DEMO_PASSWORD ?? readEnvFile(DEMO_ENV_FILE).DEMO_PASSWORD;
  if (fromEnv && fromEnv.length >= 12) return fromEnv;
  const generated = randomBytes(12).toString('base64url'); // 16 karakter acak
  mkdirSync(path.dirname(DEMO_ENV_FILE), { recursive: true });
  writeFileSync(DEMO_ENV_FILE, `# Password bersama akun DEMO RealKost (data sintetis). Jangan dibagikan di repo.\nDEMO_PASSWORD=${generated}\n`, { flag: 'wx' });
  console.log(`• Password demo dibuat acak dan disimpan di ${DEMO_ENV_FILE} (tidak dicetak).`);
  return generated;
}

/** Host endpoint Neon produksi (tanpa "-pooler"), dibaca dari berkas rahasia bila ada. */
function productionEndpoint(): string | null {
  const url = readEnvFile(path.join(SECRETS_DIR, 'neon.generated.env')).RENDER_DATABASE_URL;
  if (!url) return null;
  try { return new URL(url).hostname.split('.')[0]!.replace(/-pooler$/, ''); } catch { return null; }
}

const PRODUCTION = process.argv.includes('--production');
const EXTRA_OPEN_REVIEWS = process.argv.filter((a) => a.startsWith('--leave-review-open=')).map((a) => a.split('=')[1]!);

function checkTarget(raw: string | undefined): URL {
  if (!raw) fail('DATABASE_URL belum diisi.');
  const url = new URL(raw);
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (local && PRODUCTION) fail('--production tidak berlaku untuk database lokal.');
  if (local) {
    if (!LOCAL_TARGETS.has(dbName)) fail(`Seed demo lokal hanya untuk ${[...LOCAL_TARGETS].join(' / ')} (bukan "${dbName}").`);
    return url;
  }
  if (!process.argv.includes('--remote') || process.env.DEMO_SEED_REMOTE_HOST !== url.hostname) {
    fail('Target jarak jauh butuh --remote dan DEMO_SEED_REMOTE_HOST yang sama persis dengan host tujuan.');
  }
  const prod = productionEndpoint();
  const endpoint = url.hostname.split('.')[0]!.replace(/-pooler$/, '');
  if (PRODUCTION) {
    if (!prod || endpoint !== prod) fail('--production: host tujuan bukan endpoint produksi.');
    if (process.env.DEMO_SEED_CONFIRM_PRODUCTION !== endpoint) fail('--production butuh DEMO_SEED_CONFIRM_PRODUCTION = id endpoint produksi.');
    if (dbName !== 'realkost') fail('--production hanya untuk database "realkost".');
    return url;
  }
  if (!prod || endpoint === prod) fail('Menolak: host tujuan adalah (atau tidak bisa dibedakan dari) database produksi.');
  return url;
}

const at = (date: string, time = '09:00') => `${date} ${time}:00+07`;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const num = (id: string) => id.replace(/^[A-Z]+/, '');

async function main() {
  const target = checkTarget(process.env.DATABASE_URL);
  const data = await import(pathToFileURL(path.join(repoRoot, 'database/demo-data.mjs')).href);
  const { owners, customers, houses, rooms, bookings, payments, reviews, addMonths, orderId } = data;
  // Titik lokasi perkiraan kawasan (sintetis), satu sumber dengan scripts/demo/set-demo-locations.mjs.
  const { DEMO_LOCATIONS } = await import(pathToFileURL(path.join(repoRoot, 'scripts/demo/demo-locations.mjs')).href);
  const DEMO_COORDS = new Map<string, { lat: number; lng: number }>(DEMO_LOCATIONS.map((d: { id: string; lat: number; lng: number }) => [d.id, d]));

  const client = new pg.Client({ connectionString: target.toString() });
  await client.connect();
  try {
    const { rows: [state] } = await client.query(`select current_database() as db,
      (select count(*)::int from owner) + (select count(*)::int from customer) + (select count(*)::int from booking) as filled,
      (select count(*)::int from facility) as facilities`);
    if (state.filled > 0) fail(`Database ${state.db} sudah berisi akun/booking; seed demo hanya untuk database kosong.`);
    if (state.facilities !== 17) fail('Katalog fasilitas tidak lengkap (harus 17, dari bootstrap).');

    const password = demoPassword();
    // Hash Argon2id terpisah per akun (salt acak per hash).
    const hashFor = (_account: string) => hashPassword(password);
    const withAdmin = !process.argv.includes('--no-admin');
    const now = new Date().toISOString();

    await client.query('begin');
    await client.query(`select set_config('realkost.actor_type', 'system', true), set_config('realkost.actor_id', '', true)`);

    let adminId: string | null = null;
    if (withAdmin) {
      const { rows: [a] } = await client.query(
        `insert into admin (admin_email, admin_name, admin_password, admin_role, password_changed_at)
         values ($1, $2, $3, $4, now()) returning admin_id`,
        [DEMO_ADMIN.email, DEMO_ADMIN.name, await hashFor('admin'), PRODUCTION ? 'moderator' : 'super_admin']);
      adminId = a.admin_id;
    }

    for (const o of owners) {
      await client.query(`insert into owner (owner_id, owner_email, owner_name, owner_phone_num, owner_password,
          email_verified_at, password_changed_at, created_at)
        values ($1, $2, $3, $4, $5, now(), now(), $6)`, [num(o.id), o.email, o.name, o.phone, await hashFor(o.id), at('2025-06-01')]);
    }
    for (const c of customers) {
      await client.query(`insert into customer (cust_id, cust_email, cust_name, cust_phone_num, cust_password, cust_gender,
          email_verified_at, password_changed_at, created_at)
        values ($1, $2, $3, $4, $5, $6, now(), now(), $7)`,
      [num(c.id), c.email, c.name, c.phone, await hashFor(c.id), c.gender === 'L' ? 'Laki-laki' : 'Perempuan', at('2025-06-15')]);
    }

    for (const h of houses) {
      const suspended = h.status === 'suspended';
      const coords = DEMO_COORDS.get(num(h.id)) ?? null;
      await client.query(`insert into boardinghouse (b_house_id, owner_id, place_name, house_type, address, district, city,
          description, listing_status, submitted_at, reviewed_at, reviewed_by, moderation_note, created_at, latitude, longitude)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $12, $10, $13, $14)`, [
        num(h.id), num(h.owner), h.name, h.type, h.address, h.district, h.city,
        `${h.name}: kos ${h.type.toLowerCase()} di ${h.district}, ${h.city}. Data demo sintetis dari dataset tugas Database Technology RealKost.`,
        h.status, at('2025-06-20'), adminId,
        suspended ? 'Ditangguhkan sementara oleh moderator (data demo).' : null,
        coords?.lat ?? null, coords?.lng ?? null,
      ]);
      for (const f of h.fac) await client.query('insert into house_facility (b_house_id, facility_id) values ($1, $2)', [num(h.id), num(f)]);
    }
    for (const r of rooms) {
      await client.query(`insert into room (room_id, b_house_id, room_number, room_floor, room_size, max_occupancy,
          monthly_price, min_rent_months, room_status, created_at)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [num(r.id), num(r.house), r.no, r.floor, r.size, r.cap, r.price, r.minRent, r.status, at('2025-06-20')]);
      for (const [f, qty] of r.fac) {
        await client.query('insert into roomfacility (room_id, facility_id, total_facility) values ($1, $2, $3)', [num(r.id), num(f), qty]);
      }
    }

    // ---- Impor riwayat transaksi (lihat penjelasan di kepala berkas) ----
    for (const t of ['booking', 'payment', 'customerreview']) await client.query(`alter table ${t} disable trigger user`);

    const bookingById = new Map<string, { status: string; date: string; start: string; months: number; price: number; room: string; cust: string }>();
    for (const b of bookings) {
      bookingById.set(b.id, b);
      const decided = b.status === 'Pending' ? null : at(b.date, '12:00');
      const end = addMonths(b.start, b.months);
      const statusChanged = ({ Completed: at(end, '00:00'), Active: at(b.start, '00:00') } as Record<string, string>)[b.status] ?? decided ?? at(b.date);
      await client.query(`insert into booking (booking_id, room_id, cust_id, booking_date, date_initiation, rent_duration,
          price_per_month, total_price, end_date, booking_status, created_at, decided_at, decision_note,
          payment_due_at, cancelled_at, cancel_reason, status_changed_at)
        values ($1, $2, $3, $4::date, $5::date, $6::int, $7::numeric, $7::numeric * $6::int, ($5::date + $6::int * interval '1 month')::date, $8, $9, $10, $11,
          $12, $13, $14, $15)`, [
        num(b.id), num(b.room), num(b.cust), b.date, b.start, b.months, b.price, b.status, at(b.date), decided,
        b.status === 'Rejected' ? 'Kamar sudah dipesan penyewa lain untuk periode yang sama.' : null,
        b.status === 'AwaitingPayment' ? at(addDays(b.date, 1), '12:00') : null,
        b.status === 'Cancelled' ? at(addDays(b.date, 1), '10:00') : null,
        b.status === 'Cancelled' ? 'Penyewa membatalkan sebelum membayar.' : null,
        statusChanged,
      ]);
    }
    for (const p of payments) {
      const b = bookingById.get(p.booking)!;
      const paidAt = p.paidAt ? `${p.paidAt}:00+07` : null;
      await client.query(`insert into payment (payment_id, booking_id, provider, order_id, payment_type, payment_total,
          payment_status, paid_at, payment_date, created_at)
        values ($1, $2, 'legacy', $3, $4, $5, $6, $7, $8, $9)`, [
        num(p.id), num(p.booking), orderId(p), p.type, b.price * b.months, p.status, paidAt,
        p.paidAt ? p.paidAt.slice(0, 10) : null, at(b.date, `12:${String(p.attempt * 5).padStart(2, '0')}`),
      ]);
    }
    let reviewsImported = 0;
    for (const r of reviews) {
      if (r.booking === REVIEW_LEFT_FOR_LIVE_DEMO || EXTRA_OPEN_REVIEWS.includes(r.booking)) continue;
      const b = bookingById.get(r.booking)!;
      const house = rooms.find((x: { id: string }) => x.id === b.room).house;
      await client.query(`insert into customerreview (booking_id, cust_id, b_house_id, rating, comment, review_date,
          owner_reply, owner_replied_at, created_at)
        values ($1, $2, $3, $4, $5, $6::timestamp, $7, $8, $9)`, [
        num(r.booking), num(b.cust), num(house), r.rating, r.comment, `${r.date} 10:00`,
        r.reply, r.reply ? at(addDays(r.date, 1), '08:00') : null, at(r.date, '10:00'),
      ]);
      reviewsImported++;
    }
    for (const t of ['booking', 'payment', 'customerreview']) await client.query(`alter table ${t} enable trigger user`);
    // Tagihan bulanan untuk riwayat yang diimpor (trigger pembuat tagihan tadi dimatikan); booking lunas penuh → semua bulan Paid.
    await client.query('select realkost_backfill_invoices()');

    // Sequence ID dilanjutkan setelah ID dataset (data baru dari website mendapat ID berikutnya).
    for (const [seq, n] of [['owner_id_seq', owners.length], ['customer_id_seq', customers.length], ['boardinghouse_id_seq', houses.length],
      ['room_id_seq', rooms.length], ['booking_id_seq', bookings.length], ['payment_id_seq', payments.length]] as const) {
      await client.query('select setval($1::regclass, $2, true)', [`public.${seq}`, n]);
    }
    await client.query('commit');

    const { rows: [adv] } = await client.query('select * from realkost_advance_bookings()');
    const { rows: counts } = await client.query(`select 'owner' t, count(*)::int n from owner union all select 'customer', count(*) from customer
      union all select 'boardinghouse', count(*) from boardinghouse union all select 'room', count(*) from room
      union all select 'house_facility', count(*) from house_facility union all select 'roomfacility', count(*) from roomfacility
      union all select 'booking', count(*) from booking union all select 'payment', count(*) from payment
      union all select 'customerreview', count(*) from customerreview union all select 'admin', count(*) from admin`);
    console.log(`✔ Data demo diimpor ke ${state.db} (${now.slice(0, 10)}): ${counts.map((c) => `${c.t} ${c.n}`).join(', ')}.`);
    console.log(`• Ulasan diimpor: ${reviewsImported} dari ${reviews.length} (ulasan ${REVIEW_LEFT_FOR_LIVE_DEMO} ditulis saat demo` +
      `${EXTRA_OPEN_REVIEWS.length ? `; ${EXTRA_OPEN_REVIEWS.join(', ')} untuk verifikasi lewat website` : ''}).`);
    console.log(`• Penjadwal setelah impor: ${adv.expired_requests} Pending → Expired, ${adv.expired_payments} AwaitingPayment → Expired, ` +
      `${adv.activated} Confirmed → Active, ${adv.completed} Active → Completed (tanggal snapshot dataset 2026-12-12 sudah lewat).`);
    console.log(`• Login demo: email dari dataset (mis. ${owners[2].email} = pemilik ${owners[2].id}, ${customers[4].email} = penyewa ${customers[4].id})` +
      `${withAdmin ? `, admin ${DEMO_ADMIN.email} (${PRODUCTION ? 'moderator' : 'super_admin'})` : ''}; password: DEMO_PASSWORD di ${DEMO_ENV_FILE}.`);
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`✖ Seed demo gagal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
