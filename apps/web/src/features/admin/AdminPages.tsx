/**
 * Panel admin. Menu & tombol disembunyikan sesuai peran hanya demi kenyamanan;
 * setiap aksi tetap diperiksa backend (moderator yang memanggil API super admin mendapat 403).
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReasonDialog } from '../../components/Dialog';
import { Field } from '../../components/Field';
import f from '../../components/form.module.css';
import { api, ApiError, type AdminRole, type AdminUser } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useAuth } from '../auth/auth';
import { Dialog } from '../../components/Dialog';
import { Link } from 'react-router-dom';
import styles from '../dashboard/Dashboard.module.css';

const asApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'Terjadi kesalahan. Coba lagi.'));

export function AdminUsersPage() {
  const { account } = useAuth();
  const isSuper = account?.role === 'super_admin';
  const [type, setType] = useState<'customer' | 'owner'>('customer');
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const users = useQuery({ queryKey: ['admin', 'users', type, q, page], queryFn: () => api.admin.users({ type, q, page }) });
  const totalPages = users.data ? Math.max(1, Math.ceil(users.data.total / 20)) : 1;
  const [creating, setCreating] = useState(false);

  return (
    <>
      <header className={styles.sectionHead}>
        <div>
        <h1 className={styles.pageTitle}>Pengguna</h1>
        <p className={styles.lede}>
          {isSuper ? 'Cari, tambah, dan kelola akun pemilik kos dan penyewa. Buka nama akun untuk detail dan riwayatnya.' : 'Sebagai moderator, email ditampilkan sebagian dan nomor HP disembunyikan.'}
        </p>
        </div>
        {isSuper && <button className={f.buttonLamp} type="button" onClick={() => setCreating(true)}>Tambah akun</button>}
      </header>
      {isSuper && <CreateUserDialog open={creating} type={type} onClose={() => setCreating(false)} />}
      <form className={styles.toolbar} onSubmit={(e) => { e.preventDefault(); setPage(1); setQ(query.trim()); }}>
        <div className={f.segmented} style={{ minWidth: 260 }}>
          <label>
            <input type="radio" name="t" checked={type === 'customer'} onChange={() => { setType('customer'); setPage(1); }} />
            <b>Penyewa</b>
          </label>
          <label>
            <input type="radio" name="t" checked={type === 'owner'} onChange={() => { setType('owner'); setPage(1); }} />
            <b>Pemilik kos</b>
          </label>
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <Field label="Cari nama atau email" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button className={f.buttonGhost} type="submit">Cari</button>
      </form>

      {users.isPending ? (
        <p role="status">Memuat…</p>
      ) : users.isError ? (
        <div className={f.alert} role="alert">{users.error.message}</div>
      ) : users.data.users.length === 0 ? (
        <div className={styles.empty}><p>Tidak ada akun yang cocok.</p></div>
      ) : (
        <>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Nama</th>
                  <th>Kontak</th>
                  <th>Status</th>
                  <th>Terdaftar</th>
                  {isSuper && <th className={styles.right}>Tindakan</th>}
                </tr>
              </thead>
              <tbody>
                {users.data.users.map((u) => (
                  <UserRow key={u.id} u={u} type={type} canModerate={isSuper} />
                ))}
              </tbody>
            </table>
          </div>
          <div className={styles.toolbar} style={{ justifyContent: 'space-between' }}>
            <span className={styles.meta}>{users.data.total} akun, halaman {page} dari {totalPages}</span>
            <span className={styles.rowActions}>
              <button className={`${f.buttonGhost} ${f.small}`} disabled={page <= 1} onClick={() => setPage(page - 1)}>Sebelumnya</button>
              <button className={`${f.buttonGhost} ${f.small}`} disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Berikutnya</button>
            </span>
          </div>
        </>
      )}
    </>
  );
}

function UserRow({ u, type, canModerate }: { u: AdminUser; type: 'customer' | 'owner'; canModerate: boolean }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (body: { status: 'Active' } | { status: 'Suspended'; reason: string }) => api.admin.setUserStatus(type, u.id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }),
    onError: (e) => setError(asApiError(e).message),
  });

  const [suspending, setSuspending] = useState(false);

  return (
    <tr>
      <td>
        <Link to={`/admin/pengguna/${type}/${u.id}`}>{u.name}</Link>
        <small className="num">ID {u.id}{u.emailVerified ? '' : ', email belum diverifikasi'}</small>
      </td>
      <td>
        {u.email}
        {u.phone && <small>{u.phone}</small>}
      </td>
      <td>
        <span className={u.status === 'Active' ? styles.badgeActive : styles.badgeDanger}>{u.status === 'Active' ? 'Aktif' : 'Ditangguhkan'}</span>
        {u.suspensionReason && <small>{u.suspensionReason}</small>}
      </td>
      <td>
        {formatDate(u.createdAt)}
        <small>{u.lastLoginAt ? `Masuk terakhir ${formatDate(u.lastLoginAt)}` : 'Belum pernah masuk'}</small>
      </td>
      {canModerate && (
        <td className={styles.right}>
          {u.status === 'Active' ? (
            <button className={`${f.buttonDanger} ${f.small}`} disabled={mutation.isPending} onClick={() => { setError(null); setSuspending(true); }}>Tangguhkan</button>
          ) : (
            <button className={`${f.buttonGhost} ${f.small}`} disabled={mutation.isPending} onClick={() => mutation.mutate({ status: 'Active' })}>Aktifkan</button>
          )}
          {error && <small className={f.error} role="alert">{error}</small>}
          <ReasonDialog
            open={suspending}
            title={`Tangguhkan ${u.name}?`}
            description="Akun langsung dikeluarkan dari semua perangkat dan tidak bisa masuk sampai diaktifkan lagi. Alasan dicatat di audit log dan terlihat oleh admin lain."
            label="Alasan penangguhan"
            confirmLabel="Tangguhkan akun"
            minLength={5}
            danger
            onClose={() => setSuspending(false)}
            onConfirm={(reason) => mutation.mutateAsync({ status: 'Suspended', reason })}
          />
        </td>
      )}
    </tr>
  );
}

export function AdminTeamPage() {
  const { account } = useAuth();
  const qc = useQueryClient();
  const admins = useQuery({ queryKey: ['admin', 'admins'], queryFn: api.admin.admins });
  const [form, setForm] = useState<{ email: string; name: string; role: AdminRole }>({ email: '', name: '', role: 'moderator' });
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [suspendAdmin, setSuspendAdmin] = useState<{ id: string; name: string } | null>(null);

  const create = useMutation({
    mutationFn: () => api.admin.createAdmin(form),
    onSuccess: (a) => {
      setDone(`Undangan dikirim ke ${a.email}. Link berlaku 48 jam.`);
      setForm({ email: '', name: '', role: 'moderator' });
      qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => setError(asApiError(e)),
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { role?: AdminRole; status?: 'Active' | 'Suspended'; reason?: string } }) => api.admin.updateAdmin(id, body),
    onSuccess: () => { setRowError(null); qc.invalidateQueries({ queryKey: ['admin'] }); },
    onError: (e) => setRowError(asApiError(e).message),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    create.mutate();
  }
  const fields = error?.fieldErrors() ?? {};

  return (
    <>
      <header>
        <h1 className={styles.pageTitle}>Tim admin</h1>
        <p className={styles.lede}>Admin baru menerima link undangan untuk membuat password sendiri. Harus selalu ada minimal satu Super Admin aktif.</p>
      </header>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Undang admin</h2>
        <form className={`${f.form} ${styles.panel} ${styles.narrow}`} onSubmit={submit} noValidate>
          {done && <div className={f.success} role="status">{done}</div>}
          {error && !Object.keys(fields).length && <div className={f.alert} role="alert">{error.message}</div>}
          <Field label="Nama" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={fields.name} />
          <Field label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} error={fields.email} />
          <div className={f.field}>
            <label className={f.label} htmlFor="role">Peran</label>
            <select id="role" className={f.input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as AdminRole })}>
              <option value="moderator">Moderator: melihat data, tanpa mengubah akun</option>
              <option value="super_admin">Super Admin: akses penuh</option>
            </select>
          </div>
          <button className={f.button} type="submit" disabled={create.isPending}>{create.isPending ? 'Mengirim…' : 'Kirim undangan'}</button>
        </form>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Daftar admin</h2>
        {rowError && <div className={f.alert} role="alert">{rowError}</div>}
        {admins.isPending ? (
          <p role="status">Memuat…</p>
        ) : admins.isError ? (
          <div className={f.alert} role="alert">{admins.error.message}</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr><th>Admin</th><th>Peran</th><th>Status</th><th className={styles.right}>Tindakan</th></tr>
              </thead>
              <tbody>
                {admins.data.admins.map((a) => {
                  const self = a.id === account?.id;
                  return (
                    <tr key={a.id}>
                      <td>{a.name}{self && ' (kamu)'}<small>{a.email}</small></td>
                      <td>{a.role === 'super_admin' ? 'Super Admin' : 'Moderator'}</td>
                      <td>
                        <span className={a.status === 'Active' ? styles.badgeActive : styles.badgeDanger}>{a.status === 'Active' ? 'Aktif' : 'Ditangguhkan'}</span>
                        <small>{a.invitationPending ? 'Undangan belum dipakai' : a.lastLoginAt ? `Masuk terakhir ${formatDate(a.lastLoginAt)}` : 'Belum pernah masuk'}</small>
                      </td>
                      <td className={styles.right}>
                        {!self && (
                          <span className={styles.rowActions}>
                            <button className={`${f.buttonGhost} ${f.small}`} disabled={update.isPending}
                              onClick={() => update.mutate({ id: a.id, body: { role: a.role === 'super_admin' ? 'moderator' : 'super_admin' } })}>
                              {a.role === 'super_admin' ? 'Jadikan moderator' : 'Jadikan Super Admin'}
                            </button>
                            {a.status === 'Active' ? (
                              <button className={`${f.buttonDanger} ${f.small}`} disabled={update.isPending}
                                onClick={() => setSuspendAdmin({ id: a.id, name: a.name })}>
                                Tangguhkan
                              </button>
                            ) : (
                              <button className={`${f.buttonGhost} ${f.small}`} disabled={update.isPending}
                                onClick={() => update.mutate({ id: a.id, body: { status: 'Active' } })}>
                                Aktifkan
                              </button>
                            )}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <ReasonDialog
        open={suspendAdmin !== null}
        title={`Tangguhkan ${suspendAdmin?.name ?? 'admin'}?`}
        description="Admin ini langsung dikeluarkan dan tidak bisa masuk sampai diaktifkan lagi. Alasan dicatat di audit log."
        label="Alasan penangguhan"
        confirmLabel="Tangguhkan admin"
        minLength={5}
        danger
        onClose={() => setSuspendAdmin(null)}
        onConfirm={(reason) => update.mutateAsync({ id: suspendAdmin!.id, body: { status: 'Suspended', reason } })}
      />
    </>
  );
}

function CreateUserDialog({ open, type: initialType, onClose }: { open: boolean; type: 'customer' | 'owner'; onClose: () => void }) {
  const qc = useQueryClient();
  const [type, setType] = useState(initialType);
  const [form, setForm] = useState({ name: '', email: '', phone: '' });
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.admin.createUser(type, { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() || null }),
    onSuccess: (u) => {
      setDone(`Akun dibuat. Undangan untuk membuat password dikirim ke ${u.email} (berlaku 48 jam).`);
      setForm({ name: '', email: '', phone: '' });
      qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => setError(asApiError(e)),
  });
  const fe = error?.fieldErrors() ?? {};
  const close = () => { setError(null); setDone(null); onClose(); };
  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    create.mutate();
  }
  return (
    <Dialog open={open} title="Tambah akun" onClose={close}>
      <form className={f.form} onSubmit={submit}>
        <div className={f.segmented}>
          <label><input type="radio" name="new-type" checked={type === 'customer'} onChange={() => setType('customer')} /><b>Penyewa</b></label>
          <label><input type="radio" name="new-type" checked={type === 'owner'} onChange={() => setType('owner')} /><b>Pemilik kos</b></label>
        </div>
        <Field label="Nama lengkap" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={100} error={fe.name} />
        <Field label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required error={fe.email} />
        <Field label="Nomor HP" optional inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} error={fe.phone} hint="Contoh 081234567890." />
        <p className={styles.meta}>Tidak ada password bawaan. Pemilik akun membuat password sendiri lewat link di email undangan.</p>
        {error && Object.keys(fe).length === 0 && <div className={f.alert} role="alert">{error.message}</div>}
        {done && <div className={f.success} role="status">{done}</div>}
        <div className={styles.rowActions}>
          <button className={f.buttonLamp} type="submit" disabled={create.isPending}>{create.isPending ? 'Membuat…' : 'Buat akun & kirim undangan'}</button>
          <button className={f.buttonGhost} type="button" onClick={close}>Tutup</button>
        </div>
      </form>
    </Dialog>
  );
}
