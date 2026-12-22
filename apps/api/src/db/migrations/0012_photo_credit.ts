import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0012_photo_credit.{up,down}.sql (kredit/atribusi foto berlisensi).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0012_photo_credit.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0012_photo_credit.down.sql');
