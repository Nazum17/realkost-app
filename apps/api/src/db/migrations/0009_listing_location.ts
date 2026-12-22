import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0009_listing_location.{up,down}.sql (titik lokasi kos; lihat docs/superpowers/specs/2026-12-17-lokasi-dan-bandingkan-design.md).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0009_listing_location.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0009_listing_location.down.sql');
