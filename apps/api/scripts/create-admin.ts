/**
 * Membuat akun admin dari terminal (mis. Super Admin pertama di server baru).
 * Password TIDAK pernah diketik di CLI: akun dibuat dengan password acak yang tak diketahui siapa pun,
 * lalu link undangan (berlaku 48 jam) dikirim lewat mailer agar admin membuat password sendiri.
 *
 *   npm run admin:create -w apps/api -- --email nama@domain.com --name "Nama Admin" --role super_admin
 *
 * Undangan kedaluwarsa sebelum dibuka? Kirim ulang (token lama otomatis batal):
 *   npm run admin:create -w apps/api -- --email nama@domain.com --resend
 * Hanya untuk akun admin aktif yang belum pernah membuat password. Yang sudah punya password memakai "Lupa password".
 */
import { parseArgs } from 'node:util';
import { randomToken } from '../src/lib/crypto.js';

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', default: 'moderator' },
      resend: { type: 'boolean', default: false },
    },
  });
  const { EmailSchema } = await import('../src/modules/auth/auth.schema.js');
  const parsed = EmailSchema.safeParse(values.email ?? '');
  if (!parsed.success) throw new Error(`--email: ${parsed.error.issues[0]?.message ?? 'tidak valid'}`);
  const email = parsed.data;
  if (values.resend) return resendInvite(email);
  const name = (values.name ?? '').trim();
  if (name.length < 2) throw new Error('--name wajib diisi (minimal 2 karakter).');
  if (values.role !== 'super_admin' && values.role !== 'moderator') throw new Error('--role harus super_admin atau moderator.');
  const role = values.role;

  const { closeDatabase } = await import('../src/db/database.js');
  const { createAdmin } = await import('../src/modules/auth/accounts.repository.js');
  const { sendAdminInvite } = await import('../src/modules/auth/auth.service.js');
  const { hashPassword } = await import('../src/lib/password.js');
  const { isEmailTaken } = await import('../src/lib/pg-errors.js');
  try {
    let id: string;
    try {
      id = await createAdmin({ email, name, role, passwordHash: await hashPassword(randomToken(48)), createdBy: null });
    } catch (err) {
      if (isEmailTaken(err)) throw new Error('Email itu sudah dipakai akun lain.');
      throw err;
    }
    await sendAdminInvite(id, email, name);
    console.log(`Admin ${email} dibuat (id ${id}, ${role}). Link undangan sudah dikirim lewat mailer`);
    console.log('(development: lihat file JSON terbaru di apps/api/var/outbox).');
  } finally {
    await closeDatabase();
  }
}

async function resendInvite(email: string) {
  const { closeDatabase } = await import('../src/db/database.js');
  const { findAccountByEmail } = await import('../src/modules/auth/accounts.repository.js');
  const { sendAdminInvite } = await import('../src/modules/auth/auth.service.js');
  try {
    const a = await findAccountByEmail(email);
    if (!a || a.type !== 'admin') throw new Error('Tidak ada akun admin dengan email itu.');
    if (a.deletedAt || a.status !== 'Active') throw new Error('Akun admin itu tidak aktif.');
    // Untuk admin, emailVerifiedAt = password_changed_at: terisi berarti password sudah dibuat lewat undangan.
    if (a.emailVerifiedAt) throw new Error('Admin ini sudah membuat password. Pakai "Lupa password" di halaman login admin.');
    await sendAdminInvite(a.id, a.email, a.name);
    console.log(`Undangan baru untuk admin ${a.id} (${a.role}) sudah dikirim lewat mailer. Link lama tidak berlaku lagi.`);
  } finally {
    await closeDatabase();
  }
}

main().catch((err: unknown) => {
  console.error('admin:create gagal:', err instanceof Error ? err.message : 'kesalahan tidak dikenal');
  process.exit(1);
});
