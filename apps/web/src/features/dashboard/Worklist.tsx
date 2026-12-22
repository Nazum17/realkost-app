/**
 * Antrean kerja dan ringkasan aktivitas untuk beranda dasbor (pemilik, admin, penyewa).
 * Semua angka berasal dari endpoint yang sama dengan halaman detailnya, jadi angka di sini
 * selalu cocok dengan isi halaman yang ditautkan.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../components/StatusBadge';
import { api, type ChatSide, type ComplaintSide } from '../../lib/api';
import { COMPLAINT_STATUS } from '../../lib/labels';
import { complaintBase } from '../complaints/ComplaintsPage';
import w from './Worklist.module.css';

export interface WorkItem {
  key: string;
  label: string;
  /** Kalimat pendek saat ada pekerjaan, mis. "menunggu jawabanmu". */
  sub: string;
  count: number | undefined;
  to: string;
  /** urgent = lewat batas waktu (merah), act = perlu ditangani (kunyit). */
  tone?: 'urgent' | 'act';
}

/** Deretan ubin "Perlu ditindaklanjuti": angka besar, tautan langsung ke daftar yang sudah tersaring. */
export function Worklist({ items, title = 'Perlu ditindaklanjuti' }: { items: WorkItem[]; title?: string }) {
  const known = items.filter((i) => i.count !== undefined);
  const waiting = known.filter((i) => (i.count ?? 0) > 0).length;
  return (
    <section className={w.work} aria-labelledby="worklist-title">
      <div className={w.workHead}>
        <h2 id="worklist-title">{title}</h2>
        <span aria-live="polite">
          {known.length < items.length ? 'Memuat…' : waiting === 0 ? 'Semua beres untuk saat ini' : `${waiting} hal menunggu`}
        </span>
      </div>
      <ul className={w.tiles}>
        {items.map((i) => {
          const n = i.count ?? 0;
          const tone = i.count === undefined ? 'idle' : n > 0 ? (i.tone ?? 'act') : 'done';
          return (
            <li key={i.key}>
              <Link to={i.to} className={w.tile} data-tone={tone}>
                <b className="num">{i.count ?? '·'}</b>
                <span className={w.tileLabel}>{i.label}</span>
                <small>{i.count === undefined ? ' ' : n > 0 ? i.sub : 'Beres'}</small>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Data pengaduan aktif, dipakai lencana menu dan beranda (kunci query sama, jadi satu permintaan). */
export function useActiveComplaintList(side: ComplaintSide | null) {
  return useQuery({
    queryKey: ['complaints', side, 'list', 'active'],
    queryFn: () => api.complaints.list(side!, { status: 'active' }),
    enabled: side !== null,
    refetchInterval: 60_000,
  });
}

export function useConversations(side: ChatSide | null) {
  return useQuery({
    queryKey: ['chat', side, 'list'],
    queryFn: () => api.chat.list(side!),
    enabled: side !== null,
    refetchInterval: 30_000,
  });
}

const shortDate = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' });

/** Panel pengaduan yang masih berjalan, paling mendesak di atas. */
export function ComplaintDigest({ side, limit = 4 }: { side: ComplaintSide; limit?: number }) {
  const q = useActiveComplaintList(side);
  const base = complaintBase(side);
  const rows = q.data?.complaints.slice(0, limit) ?? [];
  const total = q.data ? q.data.summary.open + q.data.summary.inProgress : 0;
  return (
    <section className={w.panel}>
      <div className={w.panelHead}>
        <h2>Pengaduan berjalan</h2>
        <Link to={`${base}?status=active`}>{total > limit ? `Semua (${total})` : 'Buka daftar'}</Link>
      </div>
      {q.isPending ? (
        <p className={w.quiet}>Memuat…</p>
      ) : q.isError ? (
        <p className={w.quiet}>Pengaduan belum bisa dimuat.</p>
      ) : rows.length === 0 ? (
        <p className={w.quiet}>
          {side === 'customer' ? 'Tidak ada pengaduan yang sedang berjalan. Ada masalah di kamar? Laporkan dari menu Pengaduan.' : 'Tidak ada pengaduan yang sedang berjalan.'}
        </p>
      ) : (
        <ul className={w.feed}>
          {rows.map((c) => {
            const st = COMPLAINT_STATUS[c.status];
            const who = side === 'customer' ? c.owner.name : side === 'owner' ? c.tenant.name : `${c.tenant.name} ke ${c.owner.name}`;
            return (
              <li key={c.id}>
                <Link to={`${base}/${c.id}`} className={w.feedRow}>
                  <span className={w.feedMain}>
                    <b>{c.title}</b>
                    <small>{c.listing.name}{c.room.number ? `, kamar ${c.room.number}` : ''}. {side === 'customer' ? 'Pemilik' : side === 'owner' ? 'Penghuni' : 'Dari'} {who}</small>
                  </span>
                  <span className={w.feedSide}>
                    <StatusBadge label={st.label} tone={st.tone} />
                    {c.followUpOverdue && c.followUpDate ? (
                      <small data-overdue>Janji {shortDate.format(new Date(c.followUpDate))} lewat</small>
                    ) : c.priority === 'high' ? (
                      <small data-overdue>Mendesak</small>
                    ) : (
                      <small>Dibuat {shortDate.format(new Date(c.createdAt))}</small>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const timeFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Panel percakapan terbaru; yang belum dibaca ditandai. */
export function MessageDigest({ side, limit = 4 }: { side: ChatSide; limit?: number }) {
  const q = useConversations(side);
  const rows = [...(q.data?.conversations ?? [])]
    .filter((c) => c.lastMessage)
    .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''))
    .slice(0, limit);
  return (
    <section className={w.panel}>
      <div className={w.panelHead}>
        <h2>Pesan terbaru</h2>
        <Link to="/akun/pesan">Buka pesan</Link>
      </div>
      {q.isPending ? (
        <p className={w.quiet}>Memuat…</p>
      ) : q.isError ? (
        <p className={w.quiet}>Pesan belum bisa dimuat.</p>
      ) : rows.length === 0 ? (
        <p className={w.quiet}>{side === 'customer' ? 'Belum ada percakapan. Tanya pemilik kos dari halaman detail kos.' : 'Belum ada percakapan dengan calon penyewa.'}</p>
      ) : (
        <ul className={w.feed}>
          {rows.map((c) => (
            <li key={c.id}>
              <Link to={`/akun/pesan?c=${c.id}`} className={w.feedRow} data-unread={c.unread > 0 || undefined}>
                <span className={w.feedMain}>
                  <b>{c.with.name ?? 'Tanpa nama'} <span className={w.feedKos}>{c.listing.name}</span></b>
                  <small className={w.snippet}>{c.lastMessage!.mine ? 'Kamu: ' : ''}{c.lastMessage!.body}</small>
                </span>
                <span className={w.feedSide}>
                  {c.unread > 0 && <span className={w.unread} aria-label={`${c.unread} belum dibaca`}>{c.unread}</span>}
                  <small>{timeFmt.format(new Date(c.lastMessage!.at))}</small>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
