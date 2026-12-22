/**
 * Detail akun pemilik/penyewa untuk admin. Super Admin bisa mengubah nama & HP, menangguhkan/mengaktifkan,
 * dan menghapus akun yang belum punya riwayat. Moderator hanya melihat (kontak disamarkan oleh API).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Dialog, ReasonDialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import { Field } from '../../components/Field';
import f from '../../components/form.module.css';
import { api, ApiError, type AdminUserDetail, type ListingStatus, type UserType } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import { BOOKING_STATUS, LISTING_STATUS } from '../../lib/labels';
import { useAuth } from '../auth/auth';
import d from '../dashboard/Dashboard.module.css';
import s from '../dashboard/Insight.module.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Terjadi kesalahan. Coba lagi.');
const TYPE_LABEL: Record<UserType, string> = { customer: 'Penyewa', owner: 'Pemilik kos' };

export function AdminUserDetailPage() {
  const { type: rawType = '', id = '' } = useParams();
  const type: UserType = rawType === 'owner' ? 'owner' : 'customer';
  const isSuper = useAuth().account?.role === 'super_admin';
  const q = useQuery({ queryKey: ['admin', 'user', type, id], queryFn: () => api.admin.user(type, id) });

  return (
    <>
      <p><Link to="/admin/pengguna">Kembali ke Pengguna</Link></p>
      {q.isPending ? (
        <p role="status">Memuat akun…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : (
        <>
          <header className={s.head}>
            <div>
              <h1 className={d.pageTitle}>{q.data.user.name}</h1>
              <p className={d.lede}>{TYPE_LABEL[type]}, ID {q.data.user.id}</p>
            </div>
            {isSuper && <Actions detail={q.data} />}
          </header>
          <Profile detail={q.data} />
          {type === 'owner' ? <OwnerSide detail={q.data} /> : <TenantSide detail={q.data} />}
        </>
      )}
    </>
  );
}

function Profile({ detail: { user: u } }: { detail: AdminUserDetail }) {
  return (
    <dl className={`${s.kpis} ${s.profile}`}>
      <div><dt>Email</dt><dd className={s.textValue}>{u.email}<small>{u.invitationPending ? 'Undangan belum dipakai' : u.emailVerified ? 'Terverifikasi' : 'Belum diverifikasi'}</small></dd></div>
      <div><dt>Nomor HP</dt><dd className={s.textValue}>{u.phone ?? '-'}</dd></div>
      <div data-tone={u.status === 'Suspended' ? 'bad' : undefined}>
        <dt>Status</dt>
        <dd className={s.textValue}>{u.status === 'Active' ? 'Aktif' : 'Ditangguhkan'}{u.suspensionReason && <small>{u.suspensionReason}</small>}</dd>
      </div>
      <div><dt>Terdaftar</dt><dd className={s.textValue}>{formatDate(u.createdAt)}<small>{u.lastLoginAt ? `Masuk terakhir ${formatDate(u.lastLoginAt)}` : 'Belum pernah masuk'}</small></dd></div>
    </dl>
  );
}

function OwnerSide({ detail }: { detail: AdminUserDetail }) {
  const listings = detail.listings ?? [];
  return (
    <section className={d.section}>
      <div className={d.sectionHead}>
        <h2 className={d.sectionTitle}>Kos milik akun ini</h2>
        <Link to={`/admin/transaksi?ownerId=${detail.user.id}`}>Lihat transaksi</Link>
      </div>
      <p className={d.meta}>Uang masuk seluruhnya {formatRupiah(detail.money?.collected ?? 0)}, belum lunas {formatRupiah(detail.money?.outstanding ?? 0)}.</p>
      {listings.length === 0 ? (
        <div className={d.empty}><p>Belum ada kos.</p></div>
      ) : (
        <div className={d.tableWrap}>
          <table className={d.table}>
            <thead><tr><th>Kos</th><th>Status</th><th className={d.right}>Ditempati</th></tr></thead>
            <tbody>
              {listings.map((l) => {
                const st = LISTING_STATUS[l.status as ListingStatus];
                return (
                  <tr key={l.id}>
                    <td><Link to={`/admin/moderasi/${l.id}`}>{l.name}</Link><small>{l.city ?? ''}</small></td>
                    <td><span className={s.pill} data-tone={st?.tone}>{st?.label ?? l.status}</span></td>
                    <td className={d.right}>{l.occupied} / {l.rooms}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function TenantSide({ detail }: { detail: AdminUserDetail }) {
  const bookings = detail.bookings ?? [];
  const inv = detail.invoices ?? { paid: 0, unpaid: 0, overdue: 0 };
  return (
    <section className={d.section}>
      <div className={d.sectionHead}>
        <h2 className={d.sectionTitle}>Riwayat sewa</h2>
        <Link to={`/admin/transaksi?customerId=${detail.user.id}`}>Lihat transaksi</Link>
      </div>
      <p className={d.meta}>
        Sudah dibayar {formatRupiah(inv.paid)}, belum lunas {formatRupiah(inv.unpaid)}
        {inv.overdue > 0 && <>, termasuk <b>{formatRupiah(inv.overdue)} lewat jatuh tempo</b></>}.
      </p>
      {bookings.length === 0 ? (
        <div className={d.empty}><p>Belum pernah mengajukan sewa.</p></div>
      ) : (
        <div className={d.tableWrap}>
          <table className={d.table}>
            <thead><tr><th>Kos / kamar</th><th>Masa sewa</th><th>Status</th><th className={d.right}>Total</th></tr></thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.id}>
                  <td>{b.listingName}<small>Kamar {b.roomNumber ?? '-'}, pesanan {b.id}</small></td>
                  <td className={s.nowrap}>{formatDate(b.startDate)}<small>sampai {formatDate(b.endDate)} ({b.months} bln)</small></td>
                  <td><span className={s.pill} data-tone={BOOKING_STATUS[b.status].tone}>{BOOKING_STATUS[b.status].label}</span></td>
                  <td className={d.right}>{formatRupiah(b.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Actions({ detail: { user: u } }: { detail: AdminUserDetail }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'edit' | 'suspend' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: u.name, phone: u.phone ?? '' });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] });

  const status = useMutation({
    mutationFn: (body: { status: 'Active' } | { status: 'Suspended'; reason: string }) => api.admin.setUserStatus(u.type, u.id, body),
    onSuccess: refresh,
    onError: (e) => setError(errorText(e)),
  });
  const edit = useMutation({
    mutationFn: () => api.admin.updateUser(u.type, u.id, { name: form.name.trim(), phone: form.phone.trim() || null }),
    onSuccess: () => { setDialog(null); refresh(); },
    onError: (e) => setError(errorText(e)),
  });
  const remove = useMutation({
    mutationFn: () => api.admin.deleteUser(u.type, u.id),
    onSuccess: () => { refresh(); navigate('/admin/pengguna', { replace: true }); },
    onError: (e) => { setDialog(null); setError(errorText(e)); },
  });

  function submitEdit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    edit.mutate();
  }

  return (
    <div className={s.actions}>
      <div className={d.rowActions}>
        <button className={`${f.buttonGhost} ${f.small}`} type="button" onClick={() => { setError(null); setForm({ name: u.name, phone: u.phone ?? '' }); setDialog('edit'); }}>Ubah data</button>
        {u.status === 'Active' ? (
          <button className={`${f.buttonGhost} ${f.small}`} type="button" onClick={() => { setError(null); setDialog('suspend'); }}>Nonaktifkan</button>
        ) : (
          <button className={`${f.buttonGhost} ${f.small}`} type="button" disabled={status.isPending} onClick={() => { setError(null); status.mutate({ status: 'Active' }); }}>Aktifkan lagi</button>
        )}
        <button className={`${f.buttonDanger} ${f.small}`} type="button" onClick={() => { setError(null); setDialog('delete'); }}>Hapus akun</button>
      </div>
      {error && <p className={f.alert} role="alert">{error}</p>}

      <Dialog open={dialog === 'edit'} title="Ubah data akun" onClose={() => setDialog(null)}>
        <form className={s.rateForm} onSubmit={submitEdit}>
          <Field label="Nama" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={100} />
          <Field label="Nomor HP" optional inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} hint="Contoh 081234567890. Kosongkan untuk menghapus." />
          <p className={d.meta}>Email tidak bisa diubah admin; pemilik akun mengubahnya sendiri.</p>
          <div className={d.rowActions}>
            <button className={f.buttonLamp} type="submit" disabled={edit.isPending}>Simpan</button>
            <button className={f.buttonGhost} type="button" onClick={() => setDialog(null)}>Batal</button>
          </div>
        </form>
      </Dialog>

      <ReasonDialog
        open={dialog === 'suspend'}
        title={`Nonaktifkan ${u.name}?`}
        description="Akun langsung dikeluarkan dari semua perangkat dan tidak bisa masuk sampai diaktifkan lagi. Data kos, pesanan, dan tagihan tetap tersimpan."
        label="Alasan"
        confirmLabel="Nonaktifkan akun"
        minLength={5}
        danger
        onClose={() => setDialog(null)}
        onConfirm={(reason) => status.mutateAsync({ status: 'Suspended', reason })}
      />

      <Dialog open={dialog === 'delete'} title={`Hapus akun ${u.name}?`} onClose={() => setDialog(null)}>
        <p>Akun yang belum punya kos atau pesanan bisa dihapus. Akun yang sudah punya riwayat cukup dinonaktifkan agar riwayat transaksinya tetap utuh.</p>
        <div className={d.rowActions}>
          <button className={f.buttonDanger} type="button" disabled={remove.isPending} onClick={() => remove.mutate()}>Hapus akun</button>
          <button className={f.buttonGhost} type="button" onClick={() => setDialog(null)}>Batal</button>
        </div>
      </Dialog>
    </div>
  );
}
