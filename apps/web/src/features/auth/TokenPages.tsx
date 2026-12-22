/** Halaman yang dibuka dari link email: verifikasi email, lupa password, atur ulang password. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Field } from '../../components/Field';
import f from '../../components/form.module.css';
import { api, ApiError } from '../../lib/api';
import { AuthShell } from './AuthShell';
import { useAuth } from './auth';

function useEmailForm(send: (email: string) => Promise<{ message: string }>, initial = '') {
  const [email, setEmail] = useState(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      setMessage((await send(email)).message);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Terjadi kesalahan. Coba lagi.'));
    } finally {
      setPending(false);
    }
  }
  return { email, setEmail, message, error, pending, submit };
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [state, setState] = useState<'idle' | 'checking' | 'ok' | 'failed'>(token ? 'checking' : 'idle');
  const [failMessage, setFailMessage] = useState('');
  const started = useRef(false);
  const resend = useEmailForm(api.auth.resendVerification, params.get('email') ?? '');

  useEffect(() => {
    // Token sekali pakai: cegah request ganda dari StrictMode.
    if (!token || started.current) return;
    started.current = true;
    api.auth
      .verifyEmail(token)
      .then(() => setState('ok'))
      .catch((err: unknown) => {
        setFailMessage(err instanceof ApiError ? err.message : 'Verifikasi gagal.');
        setState('failed');
      });
  }, [token]);

  if (state === 'checking') return <AuthShell title="Memverifikasi email…">{null}</AuthShell>;
  if (state === 'ok') {
    return (
      <AuthShell title="Email terverifikasi" intro="Akunmu sudah aktif. Silakan masuk.">
        <Link className={f.button} to="/masuk">
          Masuk
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={state === 'failed' ? 'Link tidak berlaku' : 'Kirim ulang link verifikasi'}
      intro={state === 'failed' ? `${failMessage} Masukkan emailmu untuk mendapatkan link baru.` : 'Masukkan email yang kamu pakai saat mendaftar.'}>
      {resend.message ? (
        <div className={f.success} role="status">{resend.message}</div>
      ) : (
        <form className={f.form} onSubmit={resend.submit} noValidate>
          {resend.error && <div className={f.alert} role="alert">{resend.error.message}</div>}
          <Field label="Email" type="email" autoComplete="email" required value={resend.email}
            onChange={(e) => resend.setEmail(e.target.value)} error={resend.error?.fieldErrors().email} />
          <button className={f.button} type="submit" disabled={resend.pending}>
            {resend.pending ? 'Mengirim…' : 'Kirim link verifikasi'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const form = useEmailForm(api.auth.forgotPassword);
  return (
    <AuthShell title="Lupa password" intro="Kami kirim link untuk membuat password baru. Link berlaku 30 menit.">
      {form.message ? (
        <div className={f.form}>
          <div className={f.success} role="status">{form.message}</div>
          <Link to="/masuk">Kembali ke halaman masuk</Link>
        </div>
      ) : (
        <form className={f.form} onSubmit={form.submit} noValidate>
          {form.error && <div className={f.alert} role="alert">{form.error.message}</div>}
          <Field label="Email" type="email" autoComplete="email" required value={form.email}
            onChange={(e) => form.setEmail(e.target.value)} error={form.error?.fieldErrors().email} />
          <button className={f.button} type="submit" disabled={form.pending}>
            {form.pending ? 'Mengirim…' : 'Kirim link'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { clear } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError(new ApiError(400, 'Konfirmasi password tidak sama.', 'CLIENT', [{ path: 'confirm', message: 'Ketik ulang password yang sama.' }]));
      return;
    }
    setPending(true);
    setError(null);
    try {
      setDone((await api.auth.resetPassword(token, password)).message);
      clear();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Terjadi kesalahan. Coba lagi.'));
    } finally {
      setPending(false);
    }
  }

  if (!token) {
    return (
      <AuthShell title="Link tidak lengkap" intro="Buka link dari email secara utuh, atau minta link baru.">
        <Link className={f.button} to="/lupa-password">Minta link baru</Link>
      </AuthShell>
    );
  }
  if (done) {
    return (
      <AuthShell title="Password tersimpan" intro={done}>
        <div className={f.form}>
          <Link className={f.button} to="/masuk">Masuk sebagai penyewa / pemilik</Link>
          <Link className={f.buttonGhost} to="/admin/masuk">Masuk sebagai admin</Link>
        </div>
      </AuthShell>
    );
  }

  const fields = error?.fieldErrors() ?? {};
  return (
    <AuthShell title="Buat password baru" intro="Setelah disimpan, semua perangkat yang sedang masuk akan dikeluarkan.">
      <form className={f.form} onSubmit={submit} noValidate>
        {error && !Object.keys(fields).length && (
          <div className={f.alert} role="alert">
            {error.message} {error.code === 'TOKEN_INVALID' && <Link to="/lupa-password">Minta link baru</Link>}
          </div>
        )}
        <Field label="Password baru" type="password" autoComplete="new-password" required minLength={10} value={password}
          onChange={(e) => setPassword(e.target.value)} error={fields.password} hint="Minimal 10 karakter." />
        <Field label="Ketik ulang password baru" type="password" autoComplete="new-password" required value={confirm}
          onChange={(e) => setConfirm(e.target.value)} error={fields.confirm} />
        <button className={f.button} type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan password'}
        </button>
      </form>
    </AuthShell>
  );
}
