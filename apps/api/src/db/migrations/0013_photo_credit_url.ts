import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0013_photo_credit_url.{up,down}.sql (tautan sumber foto berlisensi).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0013_photo_credit_url.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0013_photo_credit_url.down.sql');
