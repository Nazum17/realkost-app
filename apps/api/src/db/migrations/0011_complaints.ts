import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0011_complaints.{up,down}.sql (pengaduan penghuni + penanda kos contoh).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0011_complaints.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0011_complaints.down.sql');
