import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api, ApiError, type Complaint, type ComplaintAction, type ComplaintSide, type ComplaintStatus, type ComplaintUpdate } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { COMPLAINT_CATEGORY, COMPLAINT_PRIORITY, COMPLAINT_STATUS } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';
import { complaintBase } from './ComplaintsPage';
import s from './Complaints.module.css';

const asApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'Terjadi kesalahan. Coba lagi.'));
const time = (iso: string) => new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ROLE: Record<ComplaintUpdate['author'], string> = { customer: 'Penghuni', owner: 'Pemilik', admin: 'Admin', system: 'Sistem' };

/** Tombol status yang boleh dipakai tiap pihak (sama dengan aturan trigger database). */
function statusActions(side: ComplaintSide, status: ComplaintStatus): { to: ComplaintStatus; label: string; primary?: boolean }[] {
  if (status === 'Closed') return [];
  if (side === 'owner') {
    if (status === 'Open') return [{ to: 'InProgress', label: 'Kirim & mulai proses', primary: true }, { to: 'Resolved', label: 'Kirim & tandai selesai' }];
    if (status === 'InProgress') return [{ to: 'Resolved', label: 'Kirim & tandai selesai', primary: true }];
    return [];
  }
  if (side === 'customer') {
    if (status === 'Resolved') return [{ to: 'Closed', label: 'Sudah beres, tutup pengaduan', primary: true }, { to: 'Open', label: 'Belum beres, buka lagi' }];
    if (status === 'Open') return [{ to: 'Closed', label: 'Tutup pengaduan' }];
    return [];
  }
  return [];
}

export function ComplaintDetailPage({ side }: { side: ComplaintSide }) {
  const id = Number(useParams().id);
  const q = useQuery({ queryKey: ['complaints', side, 'detail', id], queryFn: () => api.complaints.get(side, id), enabled: Number.isFinite(id) });

  if (q.isError) return <ErrorState message="Pengaduan tidak ditemukan atau gagal dimuat." retry={() => q.refetch()} />;
  if (!q.data) return <p className={d.meta}>Memuat pengaduan…</p>;
  const { complaint: c, updates } = q.data;
  const st = COMPLAINT_STATUS[c.status];

  return (
    <>
      <p className={s.back}><Link to={complaintBase(side)}>Semua pengaduan</Link></p>
      <header className={s.detailHead}>
        <div className={s.rowTop}>
          <StatusBadge label={st.label} tone={st.tone} />
          {c.priority === 'high' && <span className={s.urgent}>Mendesak</span>}
          <span className={s.cat}>{COMPLAINT_CATEGORY[c.category]}</span>
        </div>
        <h1 className={d.pageTitle}>{c.title}</h1>
        <p className={d.lede}>{c.listing.name}{c.room.number ? `, kamar ${c.room.number}` : ''}</p>
      </header>

      <div className={s.detail}>
        <section className={s.thread} aria-label="Riwayat pengaduan">
          <article className={s.msg} data-mine={side === 'customer' || undefined} data-author="customer">
            <header><b>{c.tenant.name}</b><span>Penghuni</span><time dateTime={c.createdAt}>{time(c.createdAt)}</time></header>
            <p>{c.description}</p>
          </article>
          {updates.map((u) => <UpdateItem key={u.id} u={u} />)}
          {c.status === 'Closed' && <p className={s.closedNote}>Pengaduan ditutup{c.closedAt ? ` pada ${formatDate(c.closedAt)}` : ''}. Riwayat di atas tetap tersimpan.</p>}
        </section>

        <aside className={s.aside}>
          <Facts c={c} side={side} />
          {c.status !== 'Closed' && <ActionForm c={c} side={side} />}
        </aside>
      </div>
    </>
  );
}

function UpdateItem({ u }: { u: ComplaintUpdate }) {
  const who = u.authorName ?? ROLE[u.author];
  return (
    <>
      {u.statusTo && (
        <p className={s.event}>
          <b>{who}</b> mengubah status menjadi <b>{COMPLAINT_STATUS[u.statusTo].label.toLowerCase()}</b>
          <time dateTime={u.createdAt}>{time(u.createdAt)}</time>
        </p>
      )}
      {u.followUpDate && (
        <p className={s.event}>
          <b>{who}</b> menetapkan tindak lanjut <b>{formatDate(u.followUpDate)}</b>
          {!u.statusTo && <time dateTime={u.createdAt}>{time(u.createdAt)}</time>}
        </p>
      )}
      {u.message && (
        <article className={s.msg} data-mine={u.mine || undefined} data-author={u.author}>
          <header><b>{who}</b><span>{ROLE[u.author]}</span><time dateTime={u.createdAt}>{time(u.createdAt)}</time></header>
          <p>{u.message}</p>
        </article>
      )}
    </>
  );
}

function Facts({ c, side }: { c: Complaint; side: ComplaintSide }) {
  return (
    <dl className={s.facts}>
      {side !== 'customer' && <div><dt>Penghuni</dt><dd>{side === 'admin' && c.tenant.id ? <Link to={`/admin/pengguna/customer/${c.tenant.id}`}>{c.tenant.name}</Link> : c.tenant.name}</dd></div>}
      {side !== 'owner' && <div><dt>Pemilik</dt><dd>{side === 'admin' && c.owner.id ? <Link to={`/admin/pengguna/owner/${c.owner.id}`}>{c.owner.name}</Link> : c.owner.name}</dd></div>}
      <div><dt>Prioritas</dt><dd>{COMPLAINT_PRIORITY[c.priority]}</dd></div>
      <div><dt>Dibuat</dt><dd>{formatDate(c.createdAt)}</dd></div>
      <div data-overdue={c.followUpOverdue || undefined}>
        <dt>Tindak lanjut</dt>
        <dd>{c.followUpDate ? `${formatDate(c.followUpDate)}${c.followUpOverdue ? ' (sudah lewat)' : ''}` : 'Belum ditetapkan'}</dd>
      </div>
      {c.resolvedAt && <div><dt>Ditandai selesai</dt><dd>{formatDate(c.resolvedAt)}</dd></div>}
      <div><dt>Nomor sewa</dt><dd className="num">{c.bookingId}</dd></div>
    </dl>
  );
}

function ActionForm({ c, side }: { c: Complaint; side: ComplaintSide }) {
  const qc = useQueryClient();
  const [message, setMessage] = useState('');
  const [follow, setFollow] = useState(c.followUpDate ?? '');
  const [adminStatus, setAdminStatus] = useState<ComplaintStatus>(c.status);
  const [error, setError] = useState<string | null>(null);
  const act = useMutation({
    mutationFn: (body: ComplaintAction) => api.complaints.act(side, c.id, body),
    onSuccess: (data) => {
      qc.setQueryData(['complaints', side, 'detail', c.id], data);
      qc.invalidateQueries({ queryKey: ['complaints', side, 'list'] });
      setMessage('');
      setError(null);
    },
    onError: (e) => setError(asApiError(e).message),
  });
  const canFollow = side !== 'customer';
  const build = (status?: ComplaintStatus): ComplaintAction => ({
    ...(message.trim() && { message: message.trim() }),
    ...(status && status !== c.status && { status }),
    ...(canFollow && (follow || null) !== c.followUpDate && { followUpDate: follow || null }),
  });
  const send = (status?: ComplaintStatus) => {
    const body = build(status);
    if (Object.keys(body).length === 0) { setError(side === 'owner' ? 'Tulis tanggapan, ubah status, atau atur tanggal tindak lanjut.' : 'Tulis tanggapan atau pilih tindakan.'); return; }
    act.mutate(body);
  };
  function submit(e: FormEvent) {
    e.preventDefault();
    send(side === 'admin' ? adminStatus : undefined);
  }
  const actions = statusActions(side, c.status);
  const waiting = side === 'owner' && c.status === 'Resolved';

  return (
    <form className={`${f.form} ${s.action}`} onSubmit={submit}>
      <h2>{side === 'admin' ? 'Catatan mediasi' : 'Tanggapi'}</h2>
      {waiting && <p className={s.hint}>Kamu sudah menandai selesai. Menunggu penghuni mengonfirmasi; penghuni bisa membuka lagi bila masalah belum beres.</p>}
      {side === 'customer' && c.status === 'InProgress' && <p className={s.hint}>Pemilik sedang memproses. Tambahkan keterangan di sini bila ada perkembangan.</p>}
      <label className={f.field}>
        <span className={f.label}>{side === 'admin' ? 'Catatan untuk kedua pihak' : 'Pesan'}</span>
        <textarea className={f.input} rows={4} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={side === 'owner' ? 'Contoh: Tukang datang besok jam 10 untuk mengganti kran.' : ''} />
      </label>
      {canFollow && (
        <label className={f.field}>
          <span className={f.label}>Tanggal tindak lanjut</span>
          <input className={f.input} type="date" value={follow} onChange={(e) => setFollow(e.target.value)} />
          <span className={f.hint}>Tanggal janji perbaikan. Lewat dari tanggal ini, pengaduan ditandai terlambat.</span>
        </label>
      )}
      {side === 'admin' && (
        <label className={f.field}>
          <span className={f.label}>Status</span>
          <select className={f.input} value={adminStatus} onChange={(e) => setAdminStatus(e.target.value as ComplaintStatus)}>
            {(Object.keys(COMPLAINT_STATUS) as ComplaintStatus[]).map((k) => <option key={k} value={k}>{COMPLAINT_STATUS[k].label}</option>)}
          </select>
        </label>
      )}
      {error && <div className={f.alert} role="alert">{error}</div>}
      <div className={s.buttons}>
        {side === 'admin' ? (
          <button type="submit" className={f.buttonLamp} disabled={act.isPending}>{act.isPending ? 'Menyimpan…' : 'Simpan'}</button>
        ) : (
          <>
            {actions.map((a) => (
              <button key={a.to} type="button" className={a.primary ? f.buttonLamp : f.buttonGhost} disabled={act.isPending} onClick={() => send(a.to)}>{a.label}</button>
            ))}
            <button type="submit" className={actions.length ? f.buttonGhost : f.buttonLamp} disabled={act.isPending}>{act.isPending ? 'Mengirim…' : actions.length ? 'Kirim tanggapan saja' : 'Kirim tanggapan'}</button>
          </>
        )}
      </div>
    </form>
  );
}
