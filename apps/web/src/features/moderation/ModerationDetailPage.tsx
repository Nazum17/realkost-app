import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ReasonDialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api, ApiError, type ModerationListing } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import { ACTOR, LISTING_STATUS, ROOM_STATUS } from '../../lib/labels';
import { NotFoundPage } from '../coming-soon/NotFoundPage';
import d from '../dashboard/Dashboard.module.css';
import { mapsSearchUrl } from '../../lib/geo';
import styles from './Moderation.module.css';

export function ModerationDetailPage() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['moderation', 'listing', id], queryFn: () => api.moderation.listing(id) });
  if (q.isError) {
    if (q.error instanceof ApiError && q.error.status === 404) return <NotFoundPage />;
    return <ErrorState message={q.error.message} retry={() => q.refetch()} />;
  }
  if (q.isPending) return <p role="status">Memuat listing…</p>;
  return <Detail listing={q.data.listing} />;
}

const historyLabel = (h: ModerationListing['history'][number]) => {
  if (h.action === 'listing.create') return 'Listing dibuat';
  if (h.action === 'listing.delete') return 'Listing dihapus';
  const to = h.details.to as keyof typeof LISTING_STATUS | undefined;
  return to ? `Status menjadi ${LISTING_STATUS[to]?.label.toLowerCase() ?? to}` : h.action;
};

function Detail({ listing: l }: { listing: ModerationListing }) {
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<'reject' | 'suspend' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const s = LISTING_STATUS[l.status];

  async function decide(action: 'approve' | 'reject' | 'suspend' | 'reinstate', reason?: string) {
    setBusy(true);
    setError(null);
    try {
      const r = await api.moderation.decide(l.id, action, reason);
      setDone(`Keputusan tersimpan: ${LISTING_STATUS[r.status].label.toLowerCase()}.`);
      await qc.invalidateQueries({ queryKey: ['moderation'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan keputusan.');
      throw err;
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={styles.detail}>
      <header>
        <Link to="/admin/moderasi" className={styles.back}>Antrean verifikasi</Link>
        <div className={styles.titleRow}>
          <h1 className={d.pageTitle}>{l.name}</h1>
          <StatusBadge label={s.label} tone={s.tone} />
        </div>
        <p className={d.lede}>
          {l.type && `Kos ${l.type}, `}{l.address}, {l.district}, {l.city}.{' '}
          {l.submittedAt && `Dikirim ${formatDate(l.submittedAt)}.`}
        </p>
        <p className={d.lede}>
          {l.location ? (
            <a href={mapsSearchUrl(l.location)} target="_blank" rel="noopener noreferrer">
              Cek titik di Google Maps
            </a>
          ) : (
            'Pemilik belum menandai titik lokasi.'
          )}
        </p>
      </header>

      <div className={styles.decisionBar} role="region" aria-label="Keputusan moderasi">
        {done ? (
          <p className={f.success} role="status">{done} <Link to="/admin/moderasi">Kembali ke antrean</Link></p>
        ) : (
          <>
            {l.completeness.length > 0 && (
              <p className={f.info}><b>Belum lengkap:</b> {l.completeness.join(' ')}</p>
            )}
            <div className={styles.decisionActions}>
              {l.status === 'pending_review' && (
                <>
                  <button type="button" className={f.buttonLamp} disabled={busy} onClick={() => decide('approve').catch(() => undefined)}>Setujui & tayangkan</button>
                  <button type="button" className={f.buttonDanger} disabled={busy} onClick={() => setDialog('reject')}>Minta perbaikan</button>
                </>
              )}
              {l.status === 'approved' && (
                <button type="button" className={f.buttonDanger} disabled={busy} onClick={() => setDialog('suspend')}>Tangguhkan</button>
              )}
              {l.status === 'suspended' && (
                <button type="button" className={f.button} disabled={busy} onClick={() => decide('reinstate').catch(() => undefined)}>Tayangkan kembali</button>
              )}
              {(l.status === 'draft' || l.status === 'rejected') && <p className={d.meta}>Menunggu pemilik mengirim (ulang) listing ini.</p>}
            </div>
          </>
        )}
        {error && <p className={f.alert} role="alert">{error}</p>}
      </div>

      <div className={styles.detailGrid}>
        <div className={styles.detailMain}>
          <section aria-labelledby="foto">
            <h2 id="foto" className={d.sectionTitle}>Foto ({l.photos.length})</h2>
            {l.photos.length ? (
              <ul className={styles.photoGrid}>
                {l.photos.map((p, i) => (
                  <li key={p.id}>
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noopener noreferrer">
                        <img src={p.thumbUrl ?? p.url} alt={`Foto ${i + 1}`} loading="lazy" decoding="async" width={240} height={180} />
                      </a>
                    ) : <span className={styles.noPhoto}>Tautan foto lama tidak bisa dimuat</span>}
                  </li>
                ))}
              </ul>
            ) : <p className={d.meta}>Tidak ada foto.</p>}
          </section>

          <section aria-labelledby="isi" className={styles.copy}>
            <h2 id="isi" className={d.sectionTitle}>Isi listing</h2>
            <h3>Deskripsi</h3>
            <p>{l.description ?? '–'}</p>
            <h3>Aturan</h3>
            <p>{l.rules ?? '–'}</p>
            <h3>Informasi lain</h3>
            <p>{l.extraInfo ?? '–'}</p>
            <h3>Fasilitas umum</h3>
            <p>{l.facilities.length ? l.facilities.map((x) => x.name).join(', ') : '–'}</p>
          </section>

          <section aria-labelledby="kamar">
            <h2 id="kamar" className={d.sectionTitle}>Kamar ({l.rooms.length})</h2>
            <div className={d.tableWrap}>
              <table className={d.table}>
                <thead><tr><th>Kamar</th><th>Fasilitas</th><th>Status</th><th className={d.right}>Harga / bulan</th></tr></thead>
                <tbody>
                  {l.rooms.map((r) => (
                    <tr key={r.id}>
                      <td><b>{r.number}</b><small>{[r.size, `maks. ${r.maxOccupancy} orang`, `min. ${r.minRentMonths} bulan`].filter(Boolean).join(', ')}</small></td>
                      <td>{r.facilities.map((x) => x.name).join(', ') || '–'}</td>
                      <td><StatusBadge {...ROOM_STATUS[r.status]} /></td>
                      <td className={d.right}>{formatRupiah(r.monthlyPrice)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside className={styles.detailSide}>
          <section className={d.panel}>
            <h2 className={styles.sideTitle}>Pemilik</h2>
            <p><b>{l.owner.name}</b></p>
            <p className={d.meta}>{l.owner.email}{l.owner.phone ? `, ${l.owner.phone}` : ''}</p>
            <p className={d.meta}>
              {l.owner.emailVerified ? 'Email terverifikasi' : 'Email belum terverifikasi'}
              {l.owner.status !== 'Active' && ', akun ditangguhkan'}
            </p>
          </section>
          <section>
            <h2 className={styles.sideTitle}>Jejak keputusan</h2>
            <ol className={styles.history}>
              {l.history.map((h) => (
                <li key={h.id}>
                  <b>{historyLabel(h)}</b>
                  <span>{formatDate(h.at)}, {h.actorName ?? ACTOR[h.actorType] ?? h.actorType}</span>
                  {typeof h.details.note === 'string' && h.details.note && <q>{h.details.note}</q>}
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>

      <ReasonDialog
        open={dialog === 'reject'}
        title="Minta pemilik memperbaiki listing"
        description="Pemilik melihat catatan ini di dashboard-nya. Sebutkan apa yang kurang dan cara memperbaikinya."
        label="Catatan untuk pemilik"
        confirmLabel="Kirim catatan"
        danger
        onClose={() => setDialog(null)}
        onConfirm={(reason) => decide('reject', reason)}
      />
      <ReasonDialog
        open={dialog === 'suspend'}
        title="Tangguhkan listing"
        description="Listing langsung hilang dari pencarian. Booking yang sedang berjalan tidak terpengaruh."
        label="Alasan penangguhan"
        confirmLabel="Tangguhkan"
        danger
        onClose={() => setDialog(null)}
        onConfirm={(reason) => decide('suspend', reason)}
      />
    </article>
  );
}
