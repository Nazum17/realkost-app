import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0005_listings_moderation.{up,down}.sql (lihat docs/decisions/0003-listing-booking-pembayaran.md).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0005_listings_moderation.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0005_listings_moderation.down.sql');
