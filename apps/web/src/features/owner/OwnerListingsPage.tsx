import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { StatusBadge } from '../../components/StatusBadge';
import { api } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { LISTING_STATUS } from '../../lib/labels';
import d from '../dashboard/Dashboard.module.css';
import styles from './Owner.module.css';

export function OwnerListingsPage() {
  const q = useQuery({ queryKey: ['owner', 'listings'], queryFn: api.owner.listings });

  return (
    <>
      <header className={d.sectionHead}>
        <div>
          <h1 className={d.pageTitle}>Kos saya</h1>
          <p className={d.lede}>Kelola isi listing, foto, dan kamar. Angka kamar dihitung dari pesanan: pengajuan yang belum kamu terima tidak dihitung terisi.</p>
        </div>
        <Link className={f.buttonLamp} to="/akun/kos/baru">Tambah kos</Link>
      </header>

      {q.isPending ? (
        <p role="status">Memuat kos…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : q.data.listings.length === 0 ? (
        <div className={d.empty}>
          <p>Belum ada kos atas akunmu. Mulai dengan data dasar: nama, alamat, dan tipe kos. Foto dan kamar bisa menyusul.</p>
          <Link className={f.buttonLamp} to="/akun/kos/baru">Tambah kos pertama</Link>
        </div>
      ) : (
        <ul className={styles.listingList}>
          {q.data.listings.map((l) => {
            const s = LISTING_STATUS[l.status];
            return (
              <li key={l.id} className={styles.listingRow}>
                <div className={styles.listingCover}>
                  {l.coverUrl ? <img src={l.coverUrl} alt="" loading="lazy" decoding="async" /> : <span>Belum ada foto</span>}
                </div>
                <div className={styles.listingMain}>
                  <div className={styles.listingTitle}>
                    <h2><Link to={`/akun/kos/${l.id}`}>{l.name}</Link></h2>
                    {l.archivedAt ? <StatusBadge label="Diarsipkan" tone="wait" /> : <StatusBadge label={s.label} tone={s.tone} />}
                  </div>
                  <p className={d.meta}>
                    {l.type ? `Kos ${l.type} di ` : ''}
                    {[l.district, l.city].filter(Boolean).join(', ')}
                  </p>
                  {l.roomTypes && l.roomTypes.length > 0 && (
                    <div className={styles.typeScroll}>
                      <table className={styles.typeTable}>
                        <caption className="visually-hidden">Kamar per tipe di {l.name}</caption>
                        <thead><tr><th>Tipe kamar</th><th className="num">Total</th><th className="num">Kosong</th><th className="num">Dipesan</th><th className="num">Ditempati</th><th>Mulai</th></tr></thead>
                        <tbody>
                          {l.roomTypes.map((t) => (
                            <tr key={t.type}>
                              <th scope="row">{t.type}</th>
                              <td className="num">{t.total}</td>
                              <td className="num">{t.available}</td>
                              <td className="num">{t.reserved}</td>
                              <td className="num">{t.occupied}</td>
                              <td className="num">{formatRupiah(t.minPrice)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {l.status === 'rejected' && l.moderationNote && (
                    <p className={styles.note}><b>Catatan moderator:</b> {l.moderationNote}</p>
                  )}
                  {l.status === 'suspended' && l.moderationNote && (
                    <p className={styles.note}><b>Alasan penangguhan:</b> {l.moderationNote}</p>
                  )}
                </div>
                <dl className={styles.listingFacts}>
                  <div><dt>Kosong</dt><dd className="num">{l.occupancy?.available ?? l.availableRooms} / {l.rooms}</dd></div>
                  <div><dt>Ditempati</dt><dd className="num">{l.occupancy?.occupied ?? 0}</dd></div>
                  <div><dt>Dipesan</dt><dd className="num" title="Sudah diterima, penyewa belum masuk">{l.occupancy?.reserved ?? 0}</dd></div>
                  <div><dt>Mulai dari</dt><dd className="num">{formatRupiah(l.minPrice)}</dd></div>
                  <div>
                    <dt>Pengajuan baru</dt>
                    <dd className="num">{l.pendingBookings > 0 ? <Link to="/akun/pesanan?status=Pending">{l.pendingBookings}</Link> : 0}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
