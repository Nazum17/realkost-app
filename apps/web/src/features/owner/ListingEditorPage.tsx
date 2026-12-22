import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import { StatusBadge } from '../../components/StatusBadge';
import { api, ApiError, type OwnerListing } from '../../lib/api';
import { LISTING_STATUS } from '../../lib/labels';
import { NotFoundPage } from '../coming-soon/NotFoundPage';
import d from '../dashboard/Dashboard.module.css';
import { ListingInfoForm } from './editor/ListingInfoForm';
import { PhotoManager } from './editor/PhotoManager';
import { ReadinessRail } from './editor/ReadinessRail';
import { RoomManager } from './editor/RoomManager';
import styles from './Owner.module.css';

/** /akun/kos/baru — hanya data dasar; setelah tersimpan pindah ke editor lengkap. */
export function NewListingPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const catalog = useQuery({ queryKey: ['owner', 'facility-catalog'], queryFn: api.owner.facilityCatalog, staleTime: 3_600_000 });
  return (
    <>
      <header>
        <Link to="/akun/kos" className={styles.back}>Kos saya</Link>
        <h1 className={d.pageTitle}>Tambah kos</h1>
        <p className={d.lede}>Isi data dasar dulu. Listing tersimpan sebagai draf dan belum terlihat publik sampai kamu mengirimnya untuk verifikasi.</p>
      </header>
      <ListingInfoForm
        facilities={catalog.data?.facilities ?? []}
        submitLabel="Simpan draf"
        onSubmit={async (input) => {
          const { listing } = await api.owner.createListing(input);
          qc.setQueryData(['owner', 'listing', listing.id], { listing });
          await qc.invalidateQueries({ queryKey: ['owner', 'listings'] });
          navigate(`/akun/kos/${listing.id}`, { replace: true, state: { created: true } });
        }}
      />
    </>
  );
}

export function ListingEditorPage() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['owner', 'listing', id], queryFn: () => api.owner.listing(id) });
  const catalog = useQuery({ queryKey: ['owner', 'facility-catalog'], queryFn: api.owner.facilityCatalog, staleTime: 3_600_000 });

  if (q.isError) {
    if (q.error instanceof ApiError && q.error.status === 404) return <NotFoundPage />;
    return <ErrorState message={q.error.message} retry={() => q.refetch()} />;
  }
  if (q.isPending) return <p role="status">Memuat kos…</p>;
  return <Editor listing={q.data.listing} facilities={catalog.data?.facilities ?? []} />;
}

function Editor({ listing, facilities }: { listing: OwnerListing; facilities: { id: string; name: string | null; type: 'Room' | 'Public' | null }[] }) {
  const qc = useQueryClient();
  const [saved, setSaved] = useState<string | null>(null);
  const status = LISTING_STATUS[listing.status];
  const locked = listing.status === 'suspended';

  /** Semua aksi editor mengembalikan listing terbaru dari server → cache diperbarui sekali. */
  const apply = (next: OwnerListing, message?: string) => {
    qc.setQueryData(['owner', 'listing', listing.id], { listing: next });
    void qc.invalidateQueries({ queryKey: ['owner', 'listings'] });
    void qc.invalidateQueries({ queryKey: ['owner', 'summary'] });
    setSaved(message ?? null);
  };

  return (
    <div className={styles.editor}>
      <div className={styles.editorMain}>
        <header>
          <Link to="/akun/kos" className={styles.back}>Kos saya</Link>
          <div className={styles.editorTitle}>
            <h1 className={d.pageTitle}>{listing.name}</h1>
            <StatusBadge label={status.label} tone={status.tone} />
          </div>
          {listing.status === 'approved' && (
            <p className={d.lede}>
              Listing ini sedang tayang. <Link to={`/kos/${listing.id}`}>Lihat halaman publik</Link>. Mengubah isi, fasilitas umum,
              atau menambah foto akan mengirimnya kembali ke verifikasi.
            </p>
          )}
        </header>

        {saved && <p className={styles.toast} role="status">{saved}</p>}

        <section className={styles.block} aria-labelledby="info">
          <h2 id="info" className={d.sectionTitle}>Informasi kos</h2>
          <ListingInfoForm
            initial={listing}
            facilities={facilities}
            disabled={locked}
            submitLabel="Simpan perubahan"
            onSubmit={async (input) => apply((await api.owner.updateListing(listing.id, input)).listing, 'Perubahan tersimpan.')}
          />
        </section>

        <section className={styles.block} aria-labelledby="foto">
          <h2 id="foto" className={d.sectionTitle}>Foto</h2>
          <PhotoManager listing={listing} disabled={locked} onChange={apply} />
        </section>

        <section className={styles.block} aria-labelledby="kamar">
          <h2 id="kamar" className={d.sectionTitle}>Kamar</h2>
          <RoomManager listing={listing} facilities={facilities.filter((f) => f.type === 'Room')} onChange={apply} />
        </section>
      </div>

      <ReadinessRail listing={listing} onChange={apply} />
    </div>
  );
}
