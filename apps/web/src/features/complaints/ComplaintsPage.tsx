import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Dialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import { Field } from '../../components/Field';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api, ApiError, type Complaint, type ComplaintCategory, type ComplaintFilter, type ComplaintPriority, type ComplaintSide } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { COMPLAINT_CATEGORY, COMPLAINT_PRIORITY, COMPLAINT_STATUS } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';
import s from './Complaints.module.css';

export const complaintBase = (side: ComplaintSide) => (side === 'admin' ? '/admin/pengaduan' : '/akun/pengaduan');
const asApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'Terjadi kesalahan. Coba lagi.'));

const COPY: Record<ComplaintSide, { title: string; lede: string; empty: string }> = {
  customer: {
    title: 'Pengaduan',
    lede: 'Laporkan masalah di kamar atau kos yang sedang kamu tempati. Pemilik menanggapi di sini, dan kamu yang menutup pengaduan setelah masalahnya benar-benar beres.',
    empty: 'Belum ada pengaduan. Kalau ada yang rusak atau mengganggu, ajukan pengaduan agar tercatat dan bisa dipantau.',
  },
  owner: {
    title: 'Pengaduan penghuni',
    lede: 'Keluhan dari penghuni yang sedang menyewa. Tanggapi, tetapkan tanggal tindak lanjut, lalu tandai selesai. Penghuni yang mengonfirmasi dan menutupnya.',
    empty: 'Belum ada pengaduan dari penghuni.',
  },
  admin: {
    title: 'Pengaduan penghuni',
    lede: 'Semua pengaduan di platform. Pantau yang lewat tanggal tindak lanjut dan tambahkan catatan mediasi bila pemilik dan penghuni belum sepakat.',
    empty: 'Belum ada pengaduan di platform.',
  },
};

const TABS: { key: ComplaintFilter | 'all'; label: string; count: (x: { open: number; inProgress: number; resolved: number; closed: number; total: number }) => number }[] = [
  { key: 'active', label: 'Perlu ditangani', count: (x) => x.open + x.inProgress },
  { key: 'Open', label: 'Baru', count: (x) => x.open },
  { key: 'InProgress', label: 'Diproses', count: (x) => x.inProgress },
  { key: 'Resolved', label: 'Menunggu konfirmasi', count: (x) => x.resolved },
  { key: 'Closed', label: 'Ditutup', count: (x) => x.closed },
  { key: 'all', label: 'Semua', count: (x) => x.total },
];

/** Daftar pengaduan untuk penyewa, pemilik, atau admin. */
export function ComplaintsPage({ side }: { side: ComplaintSide }) {
  const [params, setParams] = useSearchParams();
  const filter = (params.get('status') ?? 'active') as ComplaintFilter | 'all';
  const [creating, setCreating] = useState(false);
  const q = useQuery({
    queryKey: ['complaints', side, 'list', filter],
    queryFn: () => api.complaints.list(side, filter === 'all' ? {} : { status: filter }),
  });
  const copy = COPY[side];
  const sum = q.data?.summary;

  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={d.pageTitle}>{copy.title}</h1>
          <p className={d.lede}>{copy.lede}</p>
        </div>
        {side === 'customer' && (
          <button type="button" className={f.buttonLamp} onClick={() => setCreating(true)}>Ajukan pengaduan</button>
        )}
      </header>

      {sum && sum.followUpOverdue > 0 && (
        <button type="button" className={s.overdue} onClick={() => setParams({ status: 'followUpOverdue' })}>
          <b className="num">{sum.followUpOverdue}</b>
          <span>pengaduan melewati tanggal tindak lanjut yang dijanjikan. Lihat daftarnya</span>
        </button>
      )}

      <nav className={s.tabs} aria-label="Saring status pengaduan">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={filter === t.key}
            onClick={() => setParams(t.key === 'active' ? {} : { status: t.key })}
          >
            <span>{t.label}</span>
            {sum && <b className="num">{t.count(sum)}</b>}
          </button>
        ))}
        {filter === 'followUpOverdue' && <button type="button" aria-pressed="true"><span>Lewat tindak lanjut</span>{sum && <b className="num">{sum.followUpOverdue}</b>}</button>}
      </nav>

      {q.isError ? (
        <ErrorState message="Daftar pengaduan gagal dimuat." retry={() => q.refetch()} />
      ) : q.isLoading ? (
        <p className={d.meta}>Memuat pengaduan…</p>
      ) : q.data!.complaints.length === 0 ? (
        <div className={d.empty}><p>{sum?.total ? 'Tidak ada pengaduan dengan status ini.' : copy.empty}</p></div>
      ) : (
        <ol className={s.list}>
          {q.data!.complaints.map((c) => <ComplaintRow key={c.id} c={c} side={side} />)}
        </ol>
      )}

      {side === 'customer' && <CreateComplaintDialog open={creating} onClose={() => setCreating(false)} />}
    </>
  );
}

function ComplaintRow({ c, side }: { c: Complaint; side: ComplaintSide }) {
  const st = COMPLAINT_STATUS[c.status];
  const who = side === 'customer' ? `Pemilik: ${c.owner.name}` : side === 'owner' ? `Penghuni: ${c.tenant.name}` : `${c.tenant.name} ke ${c.owner.name}`;
  return (
    <li>
      <Link to={`${complaintBase(side)}/${c.id}`} className={s.row} data-status={c.status}>
        <div className={s.rowMain}>
          <div className={s.rowTop}>
            <StatusBadge label={st.label} tone={st.tone} />
            {c.priority === 'high' && <span className={s.urgent}>Mendesak</span>}
            <span className={s.cat}>{COMPLAINT_CATEGORY[c.category]}</span>
          </div>
          <h2 className={s.rowTitle}>{c.title}</h2>
          <p className={s.rowMeta}>
            <span>{c.listing.name}{c.room.number ? `, kamar ${c.room.number}` : ''}</span>
            <span>{who}</span>
          </p>
        </div>
        <dl className={s.rowSide}>
          <div><dt>Dibuat</dt><dd>{formatDate(c.createdAt)}</dd></div>
          {c.followUpDate && (c.status === 'Open' || c.status === 'InProgress') && (
            <div data-overdue={c.followUpOverdue || undefined}>
              <dt>{c.followUpOverdue ? 'Tindak lanjut lewat' : 'Tindak lanjut'}</dt>
              <dd>{formatDate(c.followUpDate)}</dd>
            </div>
          )}
          <div><dt>Tanggapan</dt><dd className="num">{c.updateCount}</dd></div>
        </dl>
      </Link>
    </li>
  );
}

function CreateComplaintDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const bookings = useQuery({ queryKey: ['customer', 'bookings'], queryFn: () => api.customer.bookings(), enabled: open });
  const active = (bookings.data?.bookings ?? []).filter((b) => b.status === 'Active');
  const [form, setForm] = useState({ bookingId: '', category: 'facility' as ComplaintCategory, title: '', description: '', priority: 'normal' as ComplaintPriority });
  const [error, setError] = useState<ApiError | null>(null);
  const bookingId = form.bookingId || active[0]?.id || '';
  const create = useMutation({
    mutationFn: () => api.complaints.create({ ...form, bookingId, title: form.title.trim(), description: form.description.trim() }),
    onSuccess: ({ complaint }) => {
      qc.invalidateQueries({ queryKey: ['complaints'] });
      onClose();
      navigate(`/akun/pengaduan/${complaint.id}`);
    },
    onError: (e) => setError(asApiError(e)),
  });
  const fe = error?.fieldErrors() ?? {};
  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    create.mutate();
  }

  return (
    <Dialog open={open} title="Ajukan pengaduan" onClose={onClose}>
      {bookings.isLoading ? (
        <p className={d.meta}>Memuat sewa…</p>
      ) : active.length === 0 ? (
        <>
          <p>Pengaduan hanya bisa dibuat untuk sewa yang sedang berjalan. Kamu belum punya sewa aktif.</p>
          <div className={d.rowActions}><button type="button" className={f.buttonGhost} onClick={onClose}>Tutup</button></div>
        </>
      ) : (
        <form className={f.form} onSubmit={submit}>
          <label className={f.field}>
            <span className={f.label}>Sewa</span>
            <select className={f.input} value={bookingId} onChange={(e) => setForm({ ...form, bookingId: e.target.value })}>
              {active.map((b) => <option key={b.id} value={b.id}>{b.listing.name}{b.room.number ? `, kamar ${b.room.number}` : ''}</option>)}
            </select>
          </label>
          <label className={f.field}>
            <span className={f.label}>Jenis masalah</span>
            <select className={f.input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as ComplaintCategory })}>
              {Object.entries(COMPLAINT_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <Field label="Judul singkat" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required minLength={5} maxLength={120} error={fe.title} hint="Contoh: Kran kamar mandi bocor sejak kemarin." />
          <label className={f.field}>
            <span className={f.label}>Ceritakan masalahnya</span>
            <textarea className={f.input} rows={5} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required minLength={10} maxLength={3000} />
            {fe.description ? <span className={f.error}>{fe.description}</span> : <span className={f.hint}>Kapan mulai terjadi, di bagian mana, dan apa dampaknya.</span>}
          </label>
          <fieldset className={s.priority}>
            <legend className={f.label}>Seberapa mendesak?</legend>
            <div className={f.segmented}>
              {(Object.keys(COMPLAINT_PRIORITY) as ComplaintPriority[]).map((p) => (
                <label key={p}><input type="radio" name="priority" checked={form.priority === p} onChange={() => setForm({ ...form, priority: p })} /><b>{COMPLAINT_PRIORITY[p]}</b></label>
              ))}
            </div>
          </fieldset>
          {error && Object.keys(fe).length === 0 && <div className={f.alert} role="alert">{error.message}</div>}
          <div className={d.rowActions}>
            <button className={f.buttonLamp} type="submit" disabled={create.isPending}>{create.isPending ? 'Mengirim…' : 'Kirim pengaduan'}</button>
            <button className={f.buttonGhost} type="button" onClick={onClose}>Batal</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
