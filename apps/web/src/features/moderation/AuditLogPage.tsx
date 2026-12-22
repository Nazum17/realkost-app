import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { api, type AuditEntry } from '../../lib/api';
import { ACTOR, BOOKING_STATUS, LISTING_STATUS, ROOM_STATUS } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';

const TARGETS = [
  { value: '', label: 'Semua' },
  { value: 'listing', label: 'Listing' },
  { value: 'room', label: 'Kamar' },
  { value: 'booking', label: 'Pesanan' },
  { value: 'platform_setting', label: 'Pengaturan' },
  { value: 'review', label: 'Ulasan' },
  { value: 'review_report', label: 'Laporan ulasan' },
  { value: 'payment', label: 'Pembayaran' },
  { value: 'customer', label: 'Akun penyewa' },
  { value: 'owner', label: 'Akun pemilik' },
  { value: 'admin', label: 'Akun admin' },
];

const TARGET_LABEL: Record<string, string> = {
  room: 'Kamar', booking: 'Pesanan', platform_setting: 'Pengaturan', customer: 'Akun penyewa', owner: 'Akun pemilik',
  admin: 'Akun admin', review: 'Ulasan', review_report: 'Laporan', payment: 'Pembayaran',
};

const ACTIONS: Record<string, string> = {
  'listing.create': 'Membuat listing',
  'listing.delete': 'Menghapus listing',
  'listing.update': 'Mengubah data listing',
  'listing.archive': 'Mengarsipkan listing',
  'listing.restore': 'Memulihkan listing dari arsip',
  'room.create': 'Menambah kamar',
  'room.update': 'Mengubah data kamar',
  'room.delete': 'Menghapus kamar',
  'booking.status_change': 'Status pesanan berubah',
  'settings.commission': 'Mengubah komisi platform',
  'user.create': 'Membuat akun',
  'user.update': 'Mengubah data akun',
  'user.delete': 'Menghapus akun',
  'review.hide': 'Menyembunyikan ulasan',
  'review.publish': 'Menampilkan ulasan',
  'review_report.resolved': 'Menutup laporan (ulasan disembunyikan)',
  'review_report.dismissed': 'Menolak laporan',
  'user.suspend': 'Menangguhkan akun',
  'user.activate': 'Mengaktifkan akun',
  'admin.create': 'Mengundang admin',
  'admin.update': 'Mengubah akun admin',
  'payment.late_settlement': 'Pembayaran masuk setelah tagihan ditutup (perlu refund manual)',
  'payment.paid_without_booking': 'Pembayaran lunas tanpa booking aktif (perlu refund manual)',
  'payment.amount_mismatch': 'Nominal pembayaran tidak cocok',
  'payment.refunded': 'Pembayaran dikembalikan',
  'payment.demo_paid': 'Pembayaran simulasi diterima (mode demo, tanpa uang sungguhan)',
};

/** Nama kolom yang mudah dibaca. Nilai sensitif (password/token) memang tidak pernah dicatat. */
const FIELD: Record<string, string> = {
  commission_rate_percent: 'Komisi', monthly_price: 'Harga/bulan', room_status: 'Status kamar', room_number: 'Nomor kamar',
  room_type: 'Tipe kamar', room_floor: 'Lantai', room_size: 'Ukuran', max_occupancy: 'Kapasitas', min_rent_months: 'Sewa minimal',
  place_name: 'Nama kos', address: 'Alamat', city: 'Kota', district: 'Kecamatan', house_type: 'Tipe kos', deposit_amount: 'Deposit',
  latitude: 'Lintang', longitude: 'Bujur', description_length: 'Panjang deskripsi', rules_length: 'Panjang aturan',
  extra_info_length: 'Panjang info tambahan', archived: 'Diarsipkan', archive_reason: 'Alasan arsip', booking_status: 'Status pesanan',
  account_status: 'Status akun', listing_status: 'Status listing', admin_role: 'Peran admin', name: 'Nama', phone: 'No. HP',
};
const MONEY = new Set(['monthly_price', 'deposit_amount']);
function show(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '–';
  if (typeof v === 'boolean') return v ? 'ya' : 'tidak';
  if (field === 'commission_rate_percent') return `${v}%`;
  const label = (map: Record<string, { label: string }>) => map[String(v)]?.label ?? String(v);
  if (field === 'listing_status') return label(LISTING_STATUS);
  if (field === 'room_status') return label(ROOM_STATUS);
  if (field === 'booking_status') return label(BOOKING_STATUS);
  if (field === 'account_status') return ({ Active: 'Aktif', Suspended: 'Ditangguhkan' } as Record<string, string>)[String(v)] ?? String(v);
  if (MONEY.has(field) && typeof v === 'number') return `Rp${v.toLocaleString('id-ID')}`;
  return String(v);
}

function Changes({ e }: { e: AuditEntry }) {
  const changes = (e.details.changes ?? (e.action === 'listing.status_change' ? { listing_status: { from: e.details.from, to: e.details.to } } : null)) as
    Record<string, { from: unknown; to: unknown }> | null;
  if (!changes || typeof changes !== 'object') return null;
  const rows = Object.entries(changes);
  if (!rows.length) return null;
  return (
    <ul className={d.changeList}>
      {rows.map(([k, c]) => (
        <li key={k}><span>{FIELD[k] ?? k}</span> <s>{show(k, c?.from)}</s> <span aria-hidden="true">→</span><span className="visually-hidden">menjadi</span> <b>{show(k, c?.to)}</b></li>
      ))}
    </ul>
  );
}

function describe(e: AuditEntry) {
  if (e.action === 'listing.status_change') {
    const to = e.details.to as keyof typeof LISTING_STATUS;
    return `Mengubah status listing menjadi ${LISTING_STATUS[to]?.label.toLowerCase() ?? String(to)}`;
  }
  return ACTIONS[e.action] ?? e.action;
}

export function AuditLogPage() {
  const [target, setTarget] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['moderation', 'audit', target, page], queryFn: () => api.moderation.audit({ targetType: target || undefined, page }) });
  const totalPages = Math.max(1, Math.ceil((q.data?.total ?? 0) / 50));

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Audit log</h1>
        <p className={d.lede}>Catatan permanen setiap tindakan penting, lengkap dengan nilai sebelum dan sesudah, pelaku, dan waktunya. Tidak bisa diubah atau dihapus, termasuk oleh Super Admin. Password dan token tidak pernah dicatat.</p>
      </header>
      <div className={d.toolbar}>
        <label className={f.field}>
          <span className={f.label}>Jenis data</span>
          <select className={f.input} value={target} onChange={(e) => { setTarget(e.target.value); setPage(1); }}>
            {TARGETS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
      </div>
      {q.isPending ? (
        <p role="status">Memuat…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : q.data.entries.length === 0 ? (
        <div className={d.empty}><p>Belum ada catatan.</p></div>
      ) : (
        <>
          <div className={d.tableWrap}>
            <table className={d.table}>
              <thead><tr><th>Waktu</th><th>Pelaku</th><th>Tindakan</th><th>Data</th></tr></thead>
              <tbody>
                {q.data.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="num">{new Date(e.at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                    <td>{e.actorName ?? ACTOR[e.actorType] ?? e.actorType}<small>{e.actorId ? `${ACTOR[e.actorType] ?? e.actorType} #${e.actorId}` : ''}</small></td>
                    <td>
                      {describe(e)}
                      {typeof e.details.note === 'string' && e.details.note && <small>"{e.details.note}"</small>}
                      <Changes e={e} />
                    </td>
                    <td>
                      {e.targetType === 'listing' && e.targetId ? <Link to={`/admin/moderasi/${e.targetId}`}>Listing #{e.targetId}</Link> : `${TARGET_LABEL[e.targetType] ?? e.targetType} #${e.targetId ?? '–'}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className={d.toolbar}>
              <button type="button" className={`${f.buttonGhost} ${f.small}`} disabled={page <= 1} onClick={() => setPage(page - 1)}>Sebelumnya</button>
              <span className="num">Halaman {page} dari {totalPages}</span>
              <button type="button" className={`${f.buttonGhost} ${f.small}`} disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Berikutnya</button>
            </div>
          )}
        </>
      )}
    </>
  );
}
