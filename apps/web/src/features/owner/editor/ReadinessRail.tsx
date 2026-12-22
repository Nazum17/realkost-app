import { useState } from 'react';
import f from '../../../components/form.module.css';
import { api, type OwnerListing } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import styles from '../Owner.module.css';
import { ArchiveDialog } from './ArchiveDialog';

/**
 * Panel "Siap tayang": setiap syarat digambarkan sebagai lampu kamar yang menyala saat terpenuhi.
 * Syarat dihitung ulang dari data server (submitBlockers) — panel ini tidak menebak sendiri.
 */
export function ReadinessRail({ listing, onChange }: { listing: OwnerListing; onChange: (l: OwnerListing, m?: string) => void }) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usablePhotos = listing.photos.filter((p) => !p.broken).length;

  const checks = [
    { label: 'Data dasar lengkap', ok: Boolean(listing.city && listing.district && listing.type) },
    { label: 'Deskripsi minimal 30 karakter', ok: (listing.description?.trim().length ?? 0) >= 30 },
    { label: 'Minimal satu kamar', ok: listing.rooms.length > 0 },
    { label: `Minimal 3 foto (${usablePhotos} sekarang)`, ok: usablePhotos >= 3 },
  ];
  const lit = checks.filter((c) => c.ok).length;

  async function act(fn: () => Promise<{ listing: OwnerListing }>, message: string) {
    setBusy(true);
    setError(null);
    try {
      onChange((await fn()).listing, message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className={styles.rail} aria-label="Kesiapan tayang">
      <div className={styles.railCard}>
        {listing.archivedAt && (
          <div className={styles.archivedBox}>
            <b>Diarsipkan {formatDate(listing.archivedAt)}</b>
            <span>Tidak tampil di pencarian dan tidak menerima pesanan baru. Penghuni yang ada tetap dilayani.</span>
            {listing.archiveReason && <span>Alasan: {listing.archiveReason}</span>}
            <button type="button" className={`${f.buttonGhost} ${f.small}`} disabled={busy}
              onClick={() => act(() => api.owner.restoreListing(listing.id), 'Kos dipulihkan dari arsip.')}>Pulihkan dari arsip</button>
          </div>
        )}
        <h2 className={styles.railTitle}>
          {listing.archivedAt ? 'Status sebelum diarsipkan' : listing.status === 'approved' ? 'Sedang tayang' : listing.status === 'pending_review' ? 'Sedang diverifikasi' : 'Siap tayang?'}
        </h2>
        <p className={styles.railMeter} aria-hidden="true">{lit} dari {checks.length} lampu menyala</p>
        <ul className={styles.lamps}>
          {checks.map((c) => (
            <li key={c.label} className={c.ok ? styles.lampOn : styles.lampOff}>
              <span className={styles.lampDot} aria-hidden="true" />
              <span>{c.label}</span>
              <span className="visually-hidden">{c.ok ? '(terpenuhi)' : '(belum)'}</span>
            </li>
          ))}
        </ul>
        {!listing.location && (
          <p className={styles.railNote}>Tambahkan titik lokasi agar kos muncul di urutan terdekat.</p>
        )}

        {listing.status === 'rejected' && listing.moderationNote && (
          <div className={f.alert}><b>Perlu perbaikan:</b> {listing.moderationNote}</div>
        )}
        {listing.status === 'suspended' && (
          <div className={f.alert}><b>Ditangguhkan:</b> {listing.moderationNote} Hubungi tim RealKost untuk membukanya kembali.</div>
        )}
        {listing.status === 'pending_review' && (
          <p className={styles.railNote}>
            Dikirim {listing.submittedAt ? formatDate(listing.submittedAt) : ''}. Tim moderasi memeriksa kelengkapan dan keaslian foto.
            Kamu masih bisa memperbaiki isi selama menunggu.
          </p>
        )}

        {(listing.status === 'draft' || listing.status === 'rejected') && (
          <button type="button" className={f.buttonLamp} disabled={!listing.canSubmit || busy}
            onClick={() => act(() => api.owner.submitListing(listing.id), 'Terkirim. Tim RealKost akan memverifikasi listing ini.')}>
            {busy ? 'Mengirim…' : listing.status === 'rejected' ? 'Kirim ulang untuk verifikasi' : 'Kirim untuk verifikasi'}
          </button>
        )}
        {listing.status === 'pending_review' && (
          <button type="button" className={f.buttonGhost} disabled={busy}
            onClick={() => act(() => api.owner.withdrawListing(listing.id), 'Pengajuan ditarik. Listing kembali menjadi draf.')}>
            Tarik pengajuan
          </button>
        )}
        {error && <p className={f.alert} role="alert">{error}</p>}
      </div>
      {listing.status !== 'suspended' && !listing.archivedAt && (
        <button type="button" className={styles.railDelete} onClick={() => setArchiveOpen(true)} disabled={busy}>Hapus / arsipkan listing ini</button>
      )}
      <ArchiveDialog listing={listing} open={archiveOpen} onClose={() => setArchiveOpen(false)} onArchived={onChange} />
    </aside>
  );
}
