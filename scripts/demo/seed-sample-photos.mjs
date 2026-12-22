#!/usr/bin/env node
/**
 * Foto CONTOH yang realistis untuk kos data demo, menggantikan gambar ilustrasi SVG.
 * Sumber & kredit: scripts/demo/sample-photos.json (foto berlisensi bebas dari tempat lain, bukan foto kos itu).
 *
 *   node scripts/demo/seed-sample-photos.mjs http://localhost:5173              (database realkost_demo)
 *   node scripts/demo/seed-sample-photos.mjs https://preview.realkost.pages.dev (Neon branch preview)
 *
 *   node scripts/demo/seed-sample-photos.mjs https://realkost.pages.dev --production   (disetujui pengguna 19-12-2026)
 *
 * Produksi hanya dengan --production: kos contoh = kos di manifes saja (005/007/008 tidak disentuh), dan foto lama yang
 * dihapus wajib persis ilustrasi SVG yang sudah diidentifikasi (PROD_ILLUSTRATIONS); bila tidak cocok, berhenti sebelum
 * ada perubahan. Alur per kos: pemilik mengunggah foto lewat website (1 foto per request) → foto lama
 * (ilustrasi) dihapus pemilik → urutan diatur → kredit tiap foto + penanda kos contoh diisi langsung di
 * database sebagai `system` → admin demo menyetujui kos yang kembali ke antrean verifikasi.
 * Kos yang fotonya sudah sesuai manifes dilewati, jadi aman dijalankan ulang.
 * Password akun demo & URL database dibaca dari realkost-secrets dan tidak dicetak.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { openDb, requireApi, resolveTarget, root, Session } from './lib.mjs';

const sharp = requireApi('sharp');
const { front: FRONT, target, base: BASE } = resolveTarget('seed-sample-photos.mjs', { allowProduction: true });
const OWNERS = ['hendra.wijaya@example.com', 'siti.rahmawati@example.com', 'bambang.prasetyo@example.com', 'dewi.lestari@example.com'];
const ADMIN = 'admin.demo@example.com';
const manifest = JSON.parse(readFileSync(path.join(root, 'scripts/demo/sample-photos.json'), 'utf8')).listings;
/** Semua kos dataset tugas adalah kos contoh (termasuk yang ditangguhkan, tanpa manifes foto). */
const SAMPLE_IDS = target === 'production' ? Object.keys(manifest) : [...new Set([...Object.keys(manifest), '001', '002', '003', '004', '005', '006'])];
/** Produksi: 10 ilustrasi kartun (2 per kos) yang boleh dihapus, dikenali dari nama file Cloudinary-nya. */
const PROD_ILLUSTRATIONS = {
  '001': ['a4a4de17-8ee2-40d8-9389-27eae8229abd', '2ab43ca1-104d-4fb9-ad86-82535aca123b'],
  '002': ['c0b593a2-c205-416a-bd9a-ce9cc987e025', 'd3a26c84-334a-4d94-a6c8-bd3a1fd7b538'],
  '003': ['350b7124-7df9-476a-9b63-21ce9f6cef62', '0c635bf0-5211-492e-aadc-dc1d3cfd66c7'],
  '004': ['343cf343-3833-424a-87ab-c77914ac6c6c', '4c27987f-ad88-4750-ae78-9925fde0c8c2'],
  '006': ['7588795a-0b22-4aee-930e-e61bef120865', 'b86da1f7-67ce-4ad0-848f-c7e316428545'],
};

const cacheDir = path.join(root, 'apps/api/var/sample-photo-cache');
mkdirSync(cacheDir, { recursive: true });
/** Unduh sekali (cache lokal, tidak masuk git), kecilkan ke lebar ≤1600 px, JPEG tanpa metadata. */
async function image(src) {
  const file = path.join(cacheDir, createHash('sha1').update(src).digest('hex').slice(0, 16) + '.jpg');
  if (existsSync(file)) return readFileSync(file);
  const res = await fetch(src, { headers: { 'User-Agent': 'realkost-demo-seed/1.0 (educational project)' }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`unduh gagal HTTP ${res.status}: ${src}`);
  const out = await sharp(Buffer.from(await res.arrayBuffer())).rotate().resize({ width: 1600, withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  writeFileSync(file, out);
  await new Promise((r) => setTimeout(r, 800));
  return out;
}

const db = await openDb(target);
const asSystem = db.asSystem;

const toApprove = [];
try {
  for (const email of OWNERS) {
    const owner = new Session(BASE, FRONT);
    await owner.login(email);
    const { json } = await owner.call('GET', '/owner/listings');
    for (const l of json.listings) {
      const items = manifest[l.id];
      if (!items) continue;
      if (l.status === 'suspended') { console.log(`• ${l.id} ${l.name}: ditangguhkan, foto tidak bisa diubah, dilewati`); continue; }
      const before = (await owner.call('GET', `/owner/listings/${l.id}`)).json.listing.photos.map((p) => p.id);
      const { rows } = await db.query('select photo_id, credit, credit_url from roomphoto where b_house_id = $1 and deleted_at is null order by sort_order, photo_id', [l.id]);
      if (rows.length === items.length && rows.every((r, i) => r.credit === items[i].credit)) {
        // Foto sudah terpasang: cukup lengkapi tautan sumber yang belum ada, tanpa unggah ulang.
        const stale = rows.filter((r, i) => r.credit_url !== (items[i].page ?? null));
        if (stale.length) await asSystem(async () => {
          for (const [i, r] of rows.entries()) await db.query('update roomphoto set credit_url = $1 where photo_id = $2 and b_house_id = $3', [items[i].page ?? null, r.photo_id, l.id]);
        });
        console.log(`• ${l.id} ${l.name}: foto contoh sudah terpasang${stale.length ? `, ${stale.length} tautan sumber dilengkapi` : ''}`);
        continue;
      }

      if (target === 'production') {
        const { rows: old } = await db.query('select photo_id, photo_url, credit from roomphoto where b_house_id = $1 and deleted_at is null order by photo_id', [l.id]);
        const expected = PROD_ILLUSTRATIONS[l.id] ?? [];
        const ok = old.length === expected.length && old.length === before.length && old.every((r) => r.credit === null && before.includes(r.photo_id) && expected.some((u) => r.photo_url.includes(`/listings/${l.id}/${u}.`)));
        if (!ok) throw new Error(`${l.id}: foto lama tidak persis ilustrasi yang diidentifikasi; dihentikan tanpa perubahan`);
      }

      const added = [];
      for (const it of items) {
        const form = new FormData();
        form.append('photos', new Blob([await image(it.src)], { type: 'image/jpeg' }), 'foto-contoh.jpg');
        const up = await owner.call('POST', `/owner/listings/${l.id}/photos`, undefined, form);
        if (up.status !== 201) throw new Error(`unggah ${l.id} gagal (HTTP ${up.status} ${up.json?.error?.code ?? ''})`);
        added.push(up.json.added[0]);
      }
      await asSystem(async () => {
        for (const [i, id] of added.entries()) await db.query('update roomphoto set credit = $1, credit_url = $4 where photo_id = $2 and b_house_id = $3', [items[i].credit, id, l.id, items[i].page ?? null]);
      });
      for (const id of before) {
        const del = await owner.call('DELETE', `/owner/listings/${l.id}/photos/${id}`);
        if (del.status !== 200) throw new Error(`hapus foto lama ${id} gagal (HTTP ${del.status} ${del.json?.error?.code ?? ''})`);
      }
      const ord = await owner.call('PUT', `/owner/listings/${l.id}/photos/order`, { photoIds: added });
      if (ord.status !== 200) throw new Error(`urutan foto ${l.id} gagal (HTTP ${ord.status})`);
      console.log(`✔ ${l.id} ${l.name}: ${added.length} foto contoh diunggah, ${before.length} foto lama dihapus`);
      if (l.status === 'approved' || l.status === 'pending_review') toApprove.push(l.id);
    }
  }

  const marked = await asSystem(() => db.query('update boardinghouse set is_sample = true where b_house_id = any($1) and is_sample = false', [SAMPLE_IDS]));
  if (marked.rowCount) console.log(`✔ ${marked.rowCount} kos ditandai sebagai kos contoh`);

  if (toApprove.length) {
    const admin = new Session(BASE, FRONT);
    await admin.login(ADMIN, '/admin');
    for (const id of toApprove) {
      const { rows: [st] } = await db.query('select listing_status from boardinghouse where b_house_id = $1', [id]);
      if (st?.listing_status !== 'pending_review') continue;
      const r = await admin.call('POST', `/admin/moderation/listings/${id}/approve`, {});
      if (r.status !== 200) throw new Error(`setujui ${id} gagal (HTTP ${r.status} ${r.json?.error?.code ?? ''})`);
      console.log(`✔ ${id}: disetujui admin demo`);
    }
  }
} finally {
  await db.end();
}
const pub = await fetch(`${BASE}/listings?pageSize=48`).then((r) => r.json());
console.log(`Kos tayang: ${pub.items.length}; berfoto: ${pub.items.filter((x) => x.coverPhotoUrl).length}; kos contoh: ${pub.items.filter((x) => x.isSample).length}`);
