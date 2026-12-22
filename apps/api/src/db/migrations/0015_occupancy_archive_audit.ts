import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0015_occupancy_archive_audit.{up,down}.sql
// (tipe kamar, arsip listing, sumber data properti, status kamar konsisten, audit sebelum/sesudah).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0015_occupancy_archive_audit.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0015_occupancy_archive_audit.down.sql');
