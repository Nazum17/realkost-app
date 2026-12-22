import { readFile } from 'node:fs/promises';
import { sql, type Kysely } from 'kysely';

/**
 * Menjalankan satu file SQL migrasi apa adanya (banyak statement sekaligus).
 * Tanpa parameter, node-postgres memakai simple query protocol yang mendukung multi-statement.
 * Migrator Kysely membungkus seluruh migrasi dalam satu transaksi (DDL PostgreSQL transaksional).
 */
export async function runSqlFile(db: Kysely<unknown>, fileName: string): Promise<void> {
  const url = new URL(`./migrations/sql/${fileName}`, import.meta.url);
  const text = await readFile(url, 'utf8');
  await sql.raw(text).execute(db);
}
