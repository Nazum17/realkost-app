#!/usr/bin/env node
/**
 * Mengisi titik lokasi kos demo yang belum punya titik (perkiraan kawasan, data sintetis).
 *
 *   DATABASE_URL=… node scripts/demo/set-demo-locations.mjs           → dry-run (bawaan): hanya menampilkan rencana
 *   DATABASE_URL=… node scripts/demo/set-demo-locations.mjs --apply   → menjalankan UPDATE dalam satu transaksi
 *
 * - Idempoten: hanya baris dengan id DAN nama yang cocok serta latitude masih kosong yang diubah.
 * - Berjalan sebagai aktor `system`, sehingga trigger 0009 tidak memicu tinjauan ulang (kos tetap tayang).
 * - Tidak mencetak URL atau kredensial. Menolak database lokal yang dilindungi.
 * - Untuk preview/produksi: jalankan hanya setelah izin eksplisit (lihat PUBLIC_DEPLOYMENT_RUNBOOK.md).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { DEMO_LOCATIONS } from './demo-locations.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pg = createRequire(path.join(root, 'apps/api/package.json'))('pg');
const FORBIDDEN = new Set(['realkost_dev', 'realkost_dbtech', 'realkost_test', 'realkost_clean_test']);
const APPLY = process.argv.includes('--apply');

function fail(msg) {
  console.error(`set-demo-locations: ${msg}`);
  process.exit(1);
}

let dbName;
try {
  dbName = decodeURIComponent(new URL(process.env.DATABASE_URL ?? '').pathname.slice(1));
} catch {
  fail('DATABASE_URL belum diisi atau tidak valid.');
}
if (!dbName) fail('DATABASE_URL tidak menyebut nama database.');
if (FORBIDDEN.has(dbName)) fail(`menolak database yang dilindungi (${dbName}).`);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const ids = DEMO_LOCATIONS.map((d) => d.id);
  const { rows } = await client.query('select b_house_id, place_name, latitude from boardinghouse where b_house_id = any($1)', [ids]);
  const byId = new Map(rows.map((r) => [String(r.b_house_id).trim(), r]));
  console.log(`Database: ${dbName} — ${APPLY ? 'MENJALANKAN' : 'dry-run (tambahkan --apply untuk menjalankan)'}`);
  let planned = 0;
  for (const d of DEMO_LOCATIONS) {
    const r = byId.get(d.id);
    const plan = !r ? 'tidak ada, dilewati'
      : r.place_name !== d.name ? 'nama berbeda, dilewati'
      : r.latitude != null ? 'sudah punya titik, dilewati'
      : `diisi ${d.lat.toFixed(6)}, ${d.lng.toFixed(6)}`;
    if (plan.startsWith('diisi')) planned++;
    console.log(`  ${d.id}  ${d.name.padEnd(22)} ${plan}`);
  }

  if (!APPLY) {
    console.log(`Rencana: ${planned} kos diisi. Tidak ada yang diubah.`);
  } else {
    await client.query('begin');
    await client.query("select set_config('realkost.actor_type', 'system', true)");
    let updated = 0;
    for (const d of DEMO_LOCATIONS) {
      const r = await client.query(
        'update boardinghouse set latitude = $3, longitude = $4 where b_house_id = $1 and place_name = $2 and latitude is null',
        [d.id, d.name, d.lat, d.lng],
      );
      updated += r.rowCount ?? 0;
    }
    await client.query('commit');
    console.log(`Selesai: ${updated} kos diperbarui.`);
  }
} catch (err) {
  await client.query('rollback').catch(() => {});
  fail(err instanceof Error ? err.message.split('\n')[0] : 'kesalahan tidak dikenal');
} finally {
  await client.end();
}
