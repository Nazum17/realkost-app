/**
 * Seed DEVELOPMENT: mengganti password teks biasa dari dump lama dengan hash Argon2id,
 * lalu membuat dua akun admin dev. Aman dijalankan berulang (idempoten).
 *
 * - Hanya berjalan bila NODE_ENV bukan production DAN database yang tersambung bernama realkost_dev.
 * - Password dev diambil dari SEED_DEV_PASSWORD di apps/api/.env. Bila belum ada, dibuat acak
 *   dan ditulis ke .env (tidak pernah dicetak ke terminal / log).
 * - Teks biasa lama tidak pernah dipakai untuk autentikasi dan ditimpa oleh hash.
 * - Setelah semua akun ber-hash, CHECK *_password_hashed_chk divalidasi sehingga database
 *   menolak password non-argon2id untuk semua baris.
 *
 * Jalankan: npm run db:seed:dev -w apps/api
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';

const ENV_PATH = fileURLToPath(new URL('../.env', import.meta.url));
const EXPECTED_DB = 'realkost_dev';

function ensureSeedPassword(): string {
  const existing = process.env.SEED_DEV_PASSWORD;
  if (existing && existing.length >= 10) return existing;
  const generated = randomBytes(12).toString('base64url'); // 16 karakter
  const current = readFileSync(ENV_PATH, 'utf8');
  appendFileSync(ENV_PATH, `${current.endsWith('\n') ? '' : '\n'}\n# Password bersama untuk akun dummy development (dibuat otomatis oleh seed-dev).\nSEED_DEV_PASSWORD=${generated}\n`);
  process.env.SEED_DEV_PASSWORD = generated;
  console.log('SEED_DEV_PASSWORD belum ada: password acak dibuat dan disimpan di apps/api/.env.');
  return generated;
}

async function main() {
  const { env } = await import('../src/config/env.js');
  if (env.NODE_ENV === 'production') throw new Error('seed-dev menolak berjalan di production.');
  const password = ensureSeedPassword();

  const { db, closeDatabase } = await import('../src/db/database.js');
  const { hashPassword } = await import('../src/lib/password.js');
  try {
    const { rows } = await sql<{ db: string }>`select current_database() as db`.execute(db);
    if (rows[0]?.db !== EXPECTED_DB) throw new Error(`Target bukan ${EXPECTED_DB}; seed dibatalkan.`);

    const now = new Date();
    const owners = await db.selectFrom('owner').select(['owner_id', 'owner_password']).execute();
    const customers = await db.selectFrom('customer').select(['cust_id', 'cust_password']).execute();
    let rehashed = 0;

    await db.transaction().execute(async (trx) => {
      for (const o of owners) {
        if (o.owner_password.startsWith('$argon2id$')) continue;
        // Salt acak per akun dibuat otomatis oleh argon2.
        await trx.updateTable('owner').set({
          owner_password: await hashPassword(password),
          password_changed_at: now,
          email_verified_at: now,
        }).where('owner_id', '=', o.owner_id).execute();
        rehashed++;
      }
      for (const c of customers) {
        if (c.cust_password.startsWith('$argon2id$')) continue;
        await trx.updateTable('customer').set({
          cust_password: await hashPassword(password),
          password_changed_at: now,
          email_verified_at: now,
        }).where('cust_id', '=', c.cust_id).execute();
        rehashed++;
      }
      // Semua baris sudah ber-hash: CHECK dijadikan VALID (gagal = transaksi batal).
      await sql`alter table owner validate constraint owner_password_hashed_chk`.execute(trx);
      await sql`alter table customer validate constraint customer_password_hashed_chk`.execute(trx);
    });
    console.log(`Akun dummy: ${owners.length} owner + ${customers.length} customer; di-hash ulang sekarang: ${rehashed}.`);

    const admins = [
      { email: 'superadmin@realkost.test', name: 'Super Admin Dev', role: 'super_admin' as const },
      { email: 'moderator@realkost.test', name: 'Moderator Dev', role: 'moderator' as const },
    ];
    let superId: string | null = null;
    for (const a of admins) {
      const found = await db.selectFrom('email_registry').selectAll().where('email_normalized', '=', a.email).executeTakeFirst();
      if (found) {
        if (found.account_type !== 'admin') throw new Error(`${a.email} sudah dipakai akun ${found.account_type}.`);
        if (a.role === 'super_admin') superId = found.account_id;
        console.log(`Admin ${a.email} sudah ada (id ${found.account_id}).`);
        continue;
      }
      const r = await db.insertInto('admin').values({
        admin_email: a.email, admin_name: a.name, admin_role: a.role,
        admin_password: await hashPassword(password), created_by: a.role === 'super_admin' ? null : superId,
        password_changed_at: now,
      }).returning('admin_id').executeTakeFirstOrThrow();
      if (a.role === 'super_admin') superId = r.admin_id;
      console.log(`Admin ${a.email} dibuat (id ${r.admin_id}, ${a.role}).`);
    }

    const check = await sql<{ t: string; total: number; hashed: number }>`
      select 'owner' t, count(*) total, count(*) filter (where owner_password like '$argon2id$%') hashed from owner
      union all select 'customer', count(*), count(*) filter (where cust_password like '$argon2id$%') from customer
      union all select 'admin', count(*), count(*) filter (where admin_password like '$argon2id$%') from admin`.execute(db);
    for (const r of check.rows) console.log(`  ${r.t}: ${r.hashed}/${r.total} argon2id`);
    const nv = await sql<{ n: number }>`select count(*) n from pg_constraint where conname like '%password_hashed_chk' and not convalidated`.execute(db);
    console.log(`  CHECK password NOT VALID tersisa: ${nv.rows[0]?.n}`);
  } finally {
    await closeDatabase();
  }
}

main().catch((err: unknown) => {
  // Jangan cetak objek error mentah (bisa memuat connection string).
  console.error('seed-dev gagal:', err instanceof Error ? err.message : 'kesalahan tidak dikenal');
  process.exit(1);
});
