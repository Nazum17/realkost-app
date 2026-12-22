import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0003_timestamps_soft_delete.{up,down}.sql (sudah ditinjau & diuji, lihat docs/phase-2/).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0003_timestamps_soft_delete.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0003_timestamps_soft_delete.down.sql');
