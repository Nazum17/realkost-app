/**
 * Runner migrasi berversi (Kysely Migrator).
 *   npm run db:migrate        → jalankan semua migrasi yang belum diterapkan
 *   npm run db:migrate:down   → batalkan SATU migrasi terakhir (rollback)
 *   npm run db:migrate:status → daftar migrasi dan statusnya (hanya membaca)
 *
 * Isi tiap migrasi ada di migrations/sql/*.sql. Semua migrasi yang tertunda dijalankan dalam
 * satu transaksi: bila satu gagal, tidak ada yang diterapkan.
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Migrator, sql, type Migration, type MigrationProvider } from 'kysely';
import { env } from '../config/env.js';
import { closeDatabase, db } from './database.js';

const command = process.argv[2] ?? 'up';
const migrationFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

// Penjaga target: database yang benar-benar terhubung harus sama dengan nama di DATABASE_URL.
const expected = decodeURIComponent(new URL(env.DATABASE_URL).pathname.replace(/^\//, ''));
const { rows } = await sql<{ db: string }>`select current_database() as db`.execute(db);
const actual = rows[0]?.db;
if (actual !== expected) {
  console.error(`✖ Terhubung ke "${actual}", padahal DATABASE_URL menunjuk "${expected}". Dibatalkan.`);
  await closeDatabase();
  process.exit(1);
}
console.log(`Target migrasi: ${actual} (${env.NODE_ENV})`);

/**
 * Provider sendiri karena FileMigrationProvider bawaan Kysely meng-import path absolut Windows
 * ("c:\\...") tanpa skema file://, yang ditolak loader ESM Node.
 */
const provider: MigrationProvider = {
  async getMigrations() {
    const migrations: Record<string, Migration> = {};
    const files = (await readdir(migrationFolder)).filter((f) => /^\d{4}_.+\.(ts|js)$/.test(f) && !f.endsWith('.d.ts')).sort();
    for (const file of files) {
      const mod = (await import(pathToFileURL(path.join(migrationFolder, file)).href)) as Migration;
      if (typeof mod.up !== 'function' || typeof mod.down !== 'function') throw new Error(`${file} wajib punya up() dan down()`);
      migrations[file.replace(/\.(ts|js)$/, '')] = { up: mod.up, down: mod.down };
    }
    return migrations;
  },
};

const migrator = new Migrator({
  db,
  provider,
  migrationTableName: 'realkost_migration',
  migrationLockTableName: 'realkost_migration_lock',
});

if (command === 'status') {
  for (const m of await migrator.getMigrations()) {
    console.log(`${m.executedAt ? '✔' : '•'} ${m.name}${m.executedAt ? `  (diterapkan ${m.executedAt.toISOString()})` : '  (belum)'}`);
  }
  await closeDatabase();
  process.exit(0);
}

const { error, results } = command === 'down' ? await migrator.migrateDown() : await migrator.migrateToLatest();

for (const r of results ?? []) {
  const mark = r.status === 'Success' ? '✔' : r.status === 'Error' ? '✖' : '•';
  console.log(`${mark} ${r.direction} ${r.migrationName} (${r.status})`);
}
if (!results?.length && !error) console.log('Tidak ada migrasi yang perlu dijalankan.');

await closeDatabase();

if (error) {
  console.error('Migrasi gagal:', error instanceof Error ? error.message : error);
  process.exit(1);
}
