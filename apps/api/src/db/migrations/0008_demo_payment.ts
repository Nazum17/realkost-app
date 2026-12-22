import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0008_demo_payment.{up,down}.sql (pembayaran simulasi untuk demo hosting gratis).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0008_demo_payment.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0008_demo_payment.down.sql');
