import { useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Field } from '../../components/Field';
import f from '../../components/form.module.css';
import { api, ApiError, type RegisterInput } from '../../lib/api';
import { AuthShell } from './AuthShell';
import { homeFor, PageLoading, useAuth } from './auth';

export function RegisterPage() {
  const { account, loading } = useAuth();
  const [params] = useSearchParams();
  const [type, setType] = useState<RegisterInput['accountType']>(params.get('sebagai') === 'pemilik' ? 'owner' : 'customer');
  const [form, setForm] = useState({ name: '', email: '', phone: '', gender: '', password: '' });
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (loading) return <PageLoading />;
  if (account) return <Navigate to={homeFor(account)} replace />;

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await api.auth.register({
        accountType: type,
        name: form.name,
        email: form.email,
        phone: form.phone.trim() || null,
        gender: type === 'customer' && form.gender ? (form.gender as 'Laki-laki' | 'Perempuan') : null,
        password: form.password,
      });
      setDone(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Terjadi kesalahan. Coba lagi.'));
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <AuthShell title="Periksa emailmu" intro={done}>
        <div className={f.form}>
          <p>
            Link verifikasi berlaku 24 jam. Tidak menerima email? Periksa folder spam, atau{' '}
            <Link to={`/verifikasi-email?email=${encodeURIComponent(form.email.trim().toLowerCase())}`}>kirim ulang link</Link>.
          </p>
          <Link className={f.buttonGhost} to="/masuk">
            Ke halaman masuk
          </Link>
        </div>
      </AuthShell>
    );
  }

  const fields = error?.fieldErrors() ?? {};

  return (
    <AuthShell
      title="Buat akun RealKost"
      intro={
        <>
          Sudah punya akun? <Link to="/masuk">Masuk</Link>.
        </>
      }
    >
      <form className={f.form} onSubmit={submit} noValidate>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className={f.label} style={{ marginBottom: '0.4rem' }}>
            Saya mendaftar sebagai
          </legend>
          <div className={f.segmented}>
            <label>
              <input type="radio" name="type" value="customer" checked={type === 'customer'} onChange={() => setType('customer')} />
              <b>Penyewa</b>
              <span>Mencari dan memesan kamar</span>
            </label>
            <label>
              <input type="radio" name="type" value="owner" checked={type === 'owner'} onChange={() => setType('owner')} />
              <b>Pemilik kos</b>
              <span>Mengelola kos dan pesanan</span>
            </label>
          </div>
        </fieldset>

        {error && !Object.keys(fields).length && (
          <div className={f.alert} role="alert">
            {error.message}
          </div>
        )}

        <Field label="Nama lengkap" name="name" autoComplete="name" required value={form.name} onChange={set('name')} error={fields.name} />
        <Field label="Email" type="email" name="email" autoComplete="email" required value={form.email} onChange={set('email')}
          error={fields.email} hint="Kami kirim link verifikasi ke alamat ini." />
        <Field label="Nomor HP" type="tel" name="phone" autoComplete="tel" inputMode="tel" optional value={form.phone}
          onChange={set('phone')} error={fields.phone} hint="Contoh 081234567890" />
        {type === 'customer' && (
          <div className={f.field}>
            <label className={f.label} htmlFor="gender">
              Jenis kelamin <span className={f.optional}>(opsional, untuk menyaring kos putra/putri)</span>
            </label>
            <select id="gender" className={f.input} value={form.gender} onChange={set('gender')}>
              <option value="">Tidak disebutkan</option>
              <option value="Perempuan">Perempuan</option>
              <option value="Laki-laki">Laki-laki</option>
            </select>
          </div>
        )}
        <Field label="Password" type="password" name="password" autoComplete="new-password" required minLength={10}
          value={form.password} onChange={set('password')} error={fields.password}
          hint="Minimal 10 karakter. Kalimat pendek yang mudah kamu ingat lebih aman daripada kata acak yang pendek." />
        <button className={f.button} type="submit" disabled={pending}>
          {pending ? 'Membuat akun…' : 'Buat akun'}
        </button>
      </form>
    </AuthShell>
  );
}
