import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Field } from '../../components/Field';
import f from '../../components/form.module.css';
import { api, ApiError } from '../../lib/api';
import { AuthShell } from './AuthShell';
import { homeFor, PageLoading, safeNext, useAuth } from './auth';

export function LoginPage({ area = 'public' }: { area?: 'public' | 'admin' }) {
  const { account, loading, setAccount } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  if (loading) return <PageLoading />;
  if (account) return <Navigate to={homeFor(account)} replace />;

  const admin = area === 'admin';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await api.auth.login({ email, password, rememberMe: admin ? false : rememberMe }, area);
      setAccount(res.account);
      navigate(safeNext(params.get('next'), homeFor(res.account)), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Terjadi kesalahan. Coba lagi.'));
      setPassword('');
    } finally {
      setPending(false);
    }
  }

  const fields = error?.fieldErrors() ?? {};

  return (
    <AuthShell
      tone={area}
      title={admin ? 'Masuk ke panel admin' : 'Masuk ke RealKost'}
      intro={
        admin ? (
          'Untuk Moderator dan Super Admin. Akun admin dibuat lewat undangan.'
        ) : (
          <>
            Belum punya akun? <Link to="/daftar">Daftar sebagai penyewa atau pemilik kos</Link>.
          </>
        )
      }
    >
      <form className={f.form} onSubmit={submit} noValidate>
        {error && !Object.keys(fields).length && (
          <div className={f.alert} role="alert">
            {error.message}
            {error.code === 'EMAIL_NOT_VERIFIED' && (
              <>
                {' '}
                <Link to={`/verifikasi-email?email=${encodeURIComponent(email)}`}>Kirim ulang link verifikasi</Link>
              </>
            )}
          </div>
        )}
        <Field label="Email" type="email" name="email" autoComplete="username" required value={email}
          onChange={(e) => setEmail(e.target.value)} error={fields.email} />
        <Field label="Password" type="password" name="password" autoComplete="current-password" required value={password}
          onChange={(e) => setPassword(e.target.value)} error={fields.password} />
        {!admin && (
          <label className={f.check}>
            <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
            Tetap masuk selama 30 hari di perangkat ini
          </label>
        )}
        <button className={f.button} type="submit" disabled={pending}>
          {pending ? 'Memeriksa…' : 'Masuk'}
        </button>
        <Link to="/lupa-password" style={{ fontSize: 'var(--fs-sm)' }}>
          Lupa password?
        </Link>
      </form>
    </AuthShell>
  );
}
