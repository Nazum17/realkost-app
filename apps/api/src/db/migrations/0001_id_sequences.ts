import type { Kysely } from 'kysely';
import { runSqlFile } from '../run-sql-file.js';

// Isi migrasi ada di ./sql/0001_id_sequences.{up,down}.sql (sudah ditinjau & diuji, lihat docs/phase-2/).
export const up = (db: Kysely<unknown>) => runSqlFile(db, '0001_id_sequences.up.sql');
export const down = (db: Kysely<unknown>) => runSqlFile(db, '0001_id_sequences.down.sql');
