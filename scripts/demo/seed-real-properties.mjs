#!/usr/bin/env node
/**
 * Properti NYATA untuk demo (manifes: scripts/demo/real-properties.json, foto: assets/property-photos/<slug>/).
 *
 *   node scripts/demo/seed-real-properties.mjs http://localhost:5173              (database realkost_demo)
 *   node scripts/demo/seed-real-properties.mjs https://preview.realkost.pages.dev (Neon branch preview)
 *
 *   node scripts/demo/seed-real-properties.mjs https://realkost.pages.dev --production     (HANYA dengan persetujuan pemilik proyek; disetujui 2026-12-20)
 *
 * Tanpa flag --production, produksi DITOLAK (resolveTarget). Alur, semuanya lewat website kecuali yang disebut:
 *   1. Akun pemilik demo baru (bila belum ada) dibuat langsung di database sebagai `system`, terverifikasi,
 *      dengan password demo dari realkost-secrets/demo.env (tidak pernah ditulis di kode / dicetak).
 *   2. Pemilik membuat listing, kamar (dengan tipe kamar), dan mengunggah foto (1 foto per request).
 *   3. Sebagai `system`: kredit foto, catatan sumber data, dan daftar data simulasi diisi.
 *   4. Pemilik mengirim ke verifikasi → admin demo menyetujui.
 *   5. Listing lama yang digantikan DIARSIPKAN oleh pemiliknya lewat website (bukan dihapus):
 *      pengajuan baru ditolak, pesanan belum bayar dibatalkan, penghuni tetap; penyewa diberi tahu lewat chat.
 * Sampul: field `cover` di manifes (nama file, mis. "05.jpg") menjadi foto pertama = thumbnail kartu listing.
 *   Foto dicocokkan ke file menurut urutan unggah (photo_id naik = urutan nama file). Urutan diatur pemilik lewat
 *   PUT photos/order (tidak memicu verifikasi ulang); foto lain tetap berurutan seperti semula.
 * Aman dijalankan ulang: setiap langkah memeriksa keadaan lebih dulu.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { openDb, requireApi, resolveTarget, root, secret, Session } from './lib.mjs';

const { front, target, base } = resolveTarget('seed-real-properties.mjs', { allowProduction: true });
const manifest = JSON.parse(readFileSync(path.join(root, 'scripts/demo/real-properties.json'), 'utf8'));
const FAC = manifest.facilities;
const ADMIN = 'admin.demo@example.com';
const log = (s) => console.log(s);
// Satu sesi per akun per jalankan (hemat percobaan login; ada batas login per email/IP).
const sessions = new Map();
const as = async (email, area = '') => {
  const key = `${email}|${area}`;
  if (!sessions.has(key)) sessions.set(key, await new Session(base, front).login(email, area));
  return sessions.get(key);
};
const photoFiles = (slug) => readdirSync(path.join(root, 'assets/property-photos', slug)).filter((f) => f.endsWith('.jpg')).sort();

const db = await openDb(target);
try {
  // ------------------------------------------------------------------ 1. pemilik demo baru
  const { hash } = requireApi('@node-rs/argon2');
  for (const o of manifest.newOwners) {
    const { rows } = await db.query('select owner_id from owner where lower(owner_email) = lower($1)', [o.email]);
    if (rows.length) { log(`• pemilik ${o.email} sudah ada`); continue; }
    const pw = await hash(secret('demo.env', 'DEMO_PASSWORD'), { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    await db.asSystem(() => db.query(
      `insert into owner (owner_email, owner_name, owner_phone_num, owner_password, email_verified_at, password_changed_at)
       values ($1, $2, $3, $4, now(), now())`, [o.email, o.name, o.phone, pw]));
    log(`✔ pemilik demo ${o.name} dibuat`);
  }

  // ------------------------------------------------------------------ 2–4. properti nyata
  let admin = null;
  for (const p of manifest.properties) {
    const owner = await as(p.owner);
    let mine = (await owner.ok('GET', '/owner/listings')).listings.find((l) => l.name === p.name && !l.archivedAt);
    if (!mine) {
      const created = await owner.ok('POST', '/owner/listings', {
        name: p.name, address: p.address, city: p.city, district: p.district, type: p.type,
        description: p.description, rules: p.rules, extraInfo: null, deposit: p.deposit,
        facilityIds: p.houseFacilities.map((k) => FAC[k]), location: p.location,
      });
      mine = created.listing;
      log(`✔ ${p.name}: listing dibuat (#${mine.id})`);
    }
    const id = mine.id;
    let detail = (await owner.ok('GET', `/owner/listings/${id}`)).listing;

    if (detail.rooms.length === 0) {
      for (const r of p.rooms) {
        await owner.ok('POST', `/owner/listings/${id}/rooms`, {
          number: r.number, type: r.type, floor: r.floor, size: r.size, maxOccupancy: 1, monthlyPrice: r.price,
          minRentMonths: 1, status: 'Available', notes: null, facilityIds: r.facilities.map((k) => FAC[k]),
        });
      }
      log(`✔ ${p.name}: ${p.rooms.length} kamar`);
    }

    if (detail.photos.length === 0) {
      const dir = path.join(root, 'assets/property-photos', p.slug);
      const files = photoFiles(p.slug);
      const added = [];
      for (const f of files) {
        const form = new FormData();
        form.append('photos', new Blob([readFileSync(path.join(dir, f))], { type: 'image/jpeg' }), f);
        const up = await owner.call('POST', `/owner/listings/${id}/photos`, undefined, form);
        if (up.status !== 201) throw new Error(`unggah ${p.slug}/${f} gagal (HTTP ${up.status} ${up.json?.error?.code ?? ''})`);
        added.push(up.json.added[0]);
      }
      await owner.ok('PUT', `/owner/listings/${id}/photos/order`, { photoIds: added });
      log(`✔ ${p.name}: ${added.length} foto diunggah`);
      detail = (await owner.ok('GET', `/owner/listings/${id}`)).listing;
    }

    if (p.cover) {
      const files = photoFiles(p.slug);
      const idx = files.indexOf(p.cover);
      const byUpload = [...detail.photos].sort((a, b) => a.id - b.id);
      if (idx < 0) throw new Error(`${p.slug}: file sampul ${p.cover} tidak ada di folder foto`);
      if (byUpload.length !== files.length) {
        log(`! ${p.name}: ${byUpload.length} foto di listing vs ${files.length} file, sampul tidak diubah otomatis`);
      } else if (detail.photos[0]?.id !== byUpload[idx].id) {
        const coverId = byUpload[idx].id;
        const photoIds = [coverId, ...detail.photos.map((x) => x.id).filter((x) => x !== coverId)];
        await owner.ok('PUT', `/owner/listings/${id}/photos/order`, { photoIds });
        log(`✔ ${p.name}: sampul diganti ke ${p.cover}`);
      } else log(`• ${p.name}: sampul sudah ${p.cover}`);
    }

    // Kredit foto + asal data + data simulasi (bukan isi listing, jadi tidak memicu verifikasi ulang).
    const creditUrl = p.photoCreditUrl === null ? null : p.mapsUrl;
    await db.asSystem(async () => {
      await db.query('update roomphoto set credit = $1, credit_url = $2 where b_house_id = $3 and deleted_at is null and credit is distinct from $1',
        [p.photoCredit, creditUrl, id]);
      await db.query(`update boardinghouse set source_note = $1, source_url = $2, simulated_fields = $3, is_sample = false
                      where b_house_id = $4 and (source_note, source_url, simulated_fields, is_sample) is distinct from ($1, $2, $3::text[], false)`,
        [p.source, p.mapsUrl, p.simulatedFields, id]);
    });

    detail = (await owner.ok('GET', `/owner/listings/${id}`)).listing;
    if (detail.status === 'draft' || detail.status === 'rejected') {
      await owner.ok('POST', `/owner/listings/${id}/submit`, {});
      detail.status = 'pending_review';
    }
    if (detail.status === 'pending_review') {
      admin ??= await as(ADMIN, '/admin');
      await admin.ok('POST', `/admin/moderation/listings/${id}/approve`, {});
      log(`✔ ${p.name}: disetujui admin demo`);
    } else log(`• ${p.name}: status ${detail.status}`);
  }

  // ------------------------------------------------------------------ 5. arsipkan listing lama
  for (const a of manifest.archive) {
    const owner = await as(a.owner);
    const l = (await owner.ok('GET', '/owner/listings')).listings.find((x) => x.id === a.id);
    if (!l) { log(`• listing ${a.id} tidak ditemukan pada ${a.owner}, dilewati`); continue; }
    if (l.archivedAt) { log(`• ${l.name} (#${a.id}) sudah diarsipkan`); continue; }
    const r = await owner.ok('POST', `/owner/listings/${a.id}/archive`, { reason: `Digantikan data properti nyata: ${a.replacedBy}` });
    const i = r.impact;
    log(`✔ ${l.name} (#${a.id}) diarsipkan: ${i.pending} pengajuan ditolak, ${i.awaitingPayment} pesanan belum bayar dibatalkan, ${i.confirmed + i.active} sewa tetap berjalan; ${r.notified} penyewa diberi tahu`);
  }
} finally {
  await db.end();
}
const pub = await fetch(`${base}/listings?pageSize=48`).then((r) => r.json());
log(`Kos tayang: ${pub.items.length} — ${pub.items.map((x) => x.name).join(', ')}`);
