/** Profil & keamanan akun sendiri. Dipakai semua peran (admin tanpa nomor HP / gender). */
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Field } from '../../components/Field';
import f from '../../components/form.module.css';
import { api, ApiError, type SessionInfo } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useAuth } from '../auth/auth';
import { AvatarEditor } from './AvatarEditor';
import styles from './Dashboard.module.css';

const asApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'Terjadi kesalahan. Coba lagi.'));

export function ProfilePage() {
  const { account, setAccount } = useAuth();
  const [form, setForm] = useState({ name: account?.name ?? '', phone: account?.phone ?? '', gender: account?.gender ?? '' });
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  if (!account) return null;
  const isAdmin = account.type === 'admin';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      const res = await api.account.updateProfile({
        name: form.name,
        ...(!isAdmin && { phone: form.phone.trim() || null }),
        ...(account?.type === 'customer' && { gender: form.gender || null }),
      });
      setAccount(res.account);
      setSaved(true);
    } catch (err) {
      setError(asApiError(err));
    } finally {
      setPending(false);
    }
  }
  const fields = error?.fieldErrors() ?? {};

  return (
    <>
      <header>
        <h1 className={styles.pageTitle}>Profil</h1>
        <p className={styles.lede}>Email dipakai untuk masuk dan belum bisa diubah dari sini.</p>
      </header>
      <form className={`${f.form} ${styles.panel} ${styles.narrow}`} onSubmit={submit} noValidate>
        {account.type === 'customer' && <AvatarEditor account={account} onChange={setAccount} />}
        {saved && <div className={f.success} role="status">Profil tersimpan.</div>}
        {error && !Object.keys(fields).length && <div className={f.alert} role="alert">{error.message}</div>}
        <Field label="Email" value={account.email} readOnly disabled />
        <Field label="Nama lengkap" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={fields.name} />
        {!isAdmin && (
          <Field label="Nomor HP" type="tel" autoComplete="tel" optional value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })} error={fields.phone} hint="Contoh 081234567890" />
        )}
        {account.type === 'customer' && (
          <div className={f.field}>
            <label className={f.label} htmlFor="gender">Jenis kelamin <span className={f.optional}>(opsional)</span></label>
            <select id="gender" className={f.input} value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
              <option value="">Tidak disebutkan</option>
              <option value="Perempuan">Perempuan</option>
              <option value="Laki-laki">Laki-laki</option>
            </select>
          </div>
        )}
        <button className={f.button} type="submit" disabled={pending}>{pending ? 'Menyimpan…' : 'Simpan profil'}</button>
      </form>
    </>
  );
}

function deviceName(ua: string | null) {
  if (!ua) return 'Perangkat tidak dikenal';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} di ${os}` : browser;
}

export function SecurityPage() {
  const { account, clear } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: ['account', 'sessions'], queryFn: api.account.sessions });
  const revoke = useMutation({
    mutationFn: (id: string) => api.account.revokeSession(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['account', 'sessions'] }),
  });
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [pwError, setPwError] = useState<ApiError | null>(null);
  const [pwDone, setPwDone] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwDone(null);
    if (pw.next !== pw.confirm) {
      setPwError(new ApiError(400, '', 'CLIENT', [{ path: 'confirm', message: 'Ketik ulang password baru yang sama.' }]));
      return;
    }
    setPending(true);
    setPwError(null);
    try {
      const res = await api.account.changePassword(pw.current, pw.next);
      setPw({ current: '', next: '', confirm: '' });
      setPwDone(res.signedOutSessions > 0 ? `Password diganti. ${res.signedOutSessions} perangkat lain sudah dikeluarkan.` : 'Password diganti.');
      qc.invalidateQueries({ queryKey: ['account', 'sessions'] });
    } catch (err) {
      setPwError(asApiError(err));
    } finally {
      setPending(false);
    }
  }

  async function logoutAll() {
    try {
      await api.auth.logoutAll();
    } finally {
      clear();
      navigate(account?.type === 'admin' ? '/admin/masuk' : '/masuk', { replace: true });
    }
  }

  const fields = pwError?.fieldErrors() ?? {};
  return (
    <>
      <header>
        <h1 className={styles.pageTitle}>Keamanan</h1>
        <p className={styles.lede}>Ganti password dan periksa perangkat yang sedang masuk ke akunmu.</p>
      </header>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Ganti password</h2>
        <form className={`${f.form} ${styles.panel} ${styles.narrow}`} onSubmit={changePassword} noValidate>
          {pwDone && <div className={f.success} role="status">{pwDone}</div>}
          {pwError && pwError.message && !Object.keys(fields).length && <div className={f.alert} role="alert">{pwError.message}</div>}
          <Field label="Password saat ini" type="password" autoComplete="current-password" value={pw.current}
            onChange={(e) => setPw({ ...pw, current: e.target.value })} error={fields.currentPassword} />
          <Field label="Password baru" type="password" autoComplete="new-password" value={pw.next}
            onChange={(e) => setPw({ ...pw, next: e.target.value })} error={fields.newPassword} hint="Minimal 10 karakter." />
          <Field label="Ketik ulang password baru" type="password" autoComplete="new-password" value={pw.confirm}
            onChange={(e) => setPw({ ...pw, confirm: e.target.value })} error={fields.confirm} />
          <button className={f.button} type="submit" disabled={pending}>{pending ? 'Menyimpan…' : 'Ganti password'}</button>
        </form>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>Perangkat yang sedang masuk</h2>
          <button type="button" className={`${f.buttonDanger} ${f.small}`} onClick={logoutAll}>Keluar dari semua perangkat</button>
        </div>
        <div className={styles.panel}>
          {sessions.isPending ? (
            <p role="status">Memuat…</p>
          ) : sessions.isError ? (
            <div className={f.alert} role="alert">{sessions.error.message}</div>
          ) : (
            <ul className={styles.sessionList}>
              {sessions.data.sessions.map((s: SessionInfo) => (
                <li key={s.id}>
                  <div>
                    <b>{deviceName(s.userAgent)}</b> {s.current && <span className={styles.badgeActive}>Perangkat ini</span>}
                    <div className={styles.meta}>
                      Masuk {formatDate(s.createdAt)}, aktif terakhir {formatDate(s.lastSeenAt)}
                      {s.rememberMe ? ', tetap masuk 30 hari' : ''}
                    </div>
                  </div>
                  {!s.current && (
                    <button type="button" className={`${f.buttonGhost} ${f.small}`} disabled={revoke.isPending}
                      onClick={() => revoke.mutate(s.id)}>
                      Keluarkan
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
