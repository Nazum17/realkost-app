import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0014_customer_avatar.{up,down}.sql (foto profil penyewa).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0014_customer_avatar.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0014_customer_avatar.down.sql');
