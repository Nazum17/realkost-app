import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog } from '../../../components/Dialog';
import f from '../../../components/form.module.css';
import { api, type OwnerListing } from '../../../lib/api';
import styles from '../Owner.module.css';

/**
 * Hapus listing yang aman: listing diarsipkan (hilang dari marketplace), riwayat tetap utuh.
 * Dampak ke pesanan dihitung server sebelum pemilik mengonfirmasi.
 */
export function ArchiveDialog({ listing, open, onClose, onArchived }: {
  listing: OwnerListing; open: boolean; onClose: () => void; onArchived: (l: OwnerListing, message: string) => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const impact = useQuery({ queryKey: ['owner', 'archive-impact', listing.id], queryFn: () => api.owner.archiveImpact(listing.id), enabled: open });
  const i = impact.data?.impact;
  const untouched = i && i.pending + i.awaitingPayment + i.confirmed + i.active === 0;

  async function archive() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.owner.archiveListing(listing.id, reason.trim() || null);
      await qc.invalidateQueries({ queryKey: ['owner'] });
      onArchived(r.listing, r.notified > 0
        ? `Kos diarsipkan. ${r.notified} penyewa sudah diberi tahu lewat chat.`
        : 'Kos diarsipkan dan tidak lagi tampil di marketplace.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengarsipkan.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Hapus "${listing.name}" dari daftar kos? Tindakan ini tidak bisa dibatalkan sendiri.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.owner.deleteListing(listing.id);
      await qc.invalidateQueries({ queryKey: ['owner'] });
      navigate('/akun/kos', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus.');
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title={`Berhenti menawarkan ${listing.name}?`} onClose={onClose}>
      <p>Kos akan diarsipkan: hilang dari pencarian dan tidak bisa dipesan lagi. Riwayat pesanan, tagihan, pembayaran, chat, dan pengaduan tetap tersimpan.</p>
      {impact.isPending ? (
        <p role="status">Menghitung dampak ke pesanan…</p>
      ) : impact.isError ? (
        <p className={f.alert} role="alert">{impact.error.message}</p>
      ) : untouched ? (
        <p className={styles.railNote}>Tidak ada pesanan yang sedang berjalan.</p>
      ) : (
        <ul className={styles.impactList}>
          {i!.pending > 0 && <li><b className="num">{i!.pending}</b> pengajuan baru akan ditolak otomatis.</li>}
          {i!.awaitingPayment > 0 && <li><b className="num">{i!.awaitingPayment}</b> pesanan yang belum dibayar akan dibatalkan dan tagihannya ditutup.</li>}
          {i!.confirmed > 0 && <li><b className="num">{i!.confirmed}</b> pesanan yang sudah dibayar tetap berlaku; penyewa masuk sesuai tanggal.</li>}
          {i!.active > 0 && <li><b className="num">{i!.active}</b> penghuni tetap tinggal; tagihan bulanan, chat, dan pengaduan berjalan seperti biasa.</li>}
          <li>Setiap penyewa di atas menerima pesan otomatis di chat.</li>
        </ul>
      )}
      <label className={f.field}>
        <span className={f.label}>Alasan (opsional, hanya untuk catatan)</span>
        <textarea className={f.input} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mis. renovasi, kos dijual, tidak lagi disewakan" />
      </label>
      {error && <p className={f.alert} role="alert">{error}</p>}
      <div className={styles.dialogActions}>
        <button type="button" className={f.buttonGhost} onClick={onClose} disabled={busy}>Batal</button>
        {untouched && <button type="button" className={f.buttonGhost} onClick={remove} disabled={busy}>Hapus permanen</button>}
        <button type="button" className={f.buttonLamp} onClick={archive} disabled={busy || impact.isPending}>{busy ? 'Memproses…' : 'Arsipkan kos'}</button>
      </div>
    </Dialog>
  );
}
