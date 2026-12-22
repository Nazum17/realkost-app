import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0010_marketplace_ops.{up,down}.sql (tagihan bulanan, komisi, chat;
// lihat docs/superpowers/specs/2026-12-18-realkost-v2-design.md).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0010_marketplace_ops.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0010_marketplace_ops.down.sql');
