import { z } from 'zod';

/** Email selalu dinormalkan (trim + huruf kecil) sebelum menyentuh database, sesuai CHECK di M04. */
export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(6, 'Email terlalu pendek.')
  .max(100, 'Email maksimal 100 karakter.')
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Format email tidak valid.');

/**
 * Kebijakan password (OWASP ASVS): minimal 10 karakter, maksimal 128, tanpa aturan komposisi
 * yang memaksa simbol. Panjang lebih penting daripada variasi karakter.
 */
export const PasswordSchema = z
  .string()
  .min(10, 'Password minimal 10 karakter.')
  .max(128, 'Password maksimal 128 karakter.')
  .refine((v) => v.trim().length >= 10, 'Password tidak boleh hanya spasi.');

export const NameSchema = z.string().trim().min(2, 'Nama minimal 2 karakter.').max(100, 'Nama maksimal 100 karakter.');
export const PhoneSchema = z
  .string()
  .trim()
  .regex(/^(\+62|62|0)8[0-9]{7,12}$/, 'Nomor HP harus nomor Indonesia, contoh 081234567890.')
  .nullable()
  .optional();
const GenderSchema = z.enum(['Laki-laki', 'Perempuan']).nullable().optional();

/** Jenis akun yang boleh mendaftar sendiri. Admin TIDAK bisa mendaftar lewat API publik. */
export const RegisterSchema = z
  .object({
    accountType: z.enum(['customer', 'owner']),
    name: NameSchema,
    email: EmailSchema,
    phone: PhoneSchema,
    gender: GenderSchema,
    password: PasswordSchema,
  })
  .strict()
  .refine((v) => !v.password.toLowerCase().includes(v.email.split('@')[0] ?? '\u0000'), {
    path: ['password'],
    message: 'Password tidak boleh memuat bagian email.',
  });

export const LoginSchema = z
  .object({
    email: EmailSchema,
    // Saat login panjang tidak divalidasi ketat (akun lama), hanya dibatasi agar tidak membebani argon2.
    password: z.string().min(1, 'Password wajib diisi.').max(128),
    rememberMe: z.boolean().optional().default(false),
  })
  .strict();

export const TokenSchema = z.object({ token: z.string().min(40).max(64) }).strict();
export const EmailOnlySchema = z.object({ email: EmailSchema }).strict();
export const ResetPasswordSchema = z.object({ token: z.string().min(40).max(64), password: PasswordSchema }).strict();
export const ChangePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: PasswordSchema })
  .strict()
  .refine((v) => v.currentPassword !== v.newPassword, { path: ['newPassword'], message: 'Password baru harus berbeda.' });

export const ProfileSchema = z
  .object({ name: NameSchema.optional(), phone: PhoneSchema, gender: GenderSchema })
  .strict();
