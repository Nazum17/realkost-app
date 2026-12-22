import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { COMPARE_MAX, useCompare } from '../../lib/compare';
import { Photo } from '../../components/Photo';
import s from './Compare.module.css';

/** Baki melayang di bawah layar: kos yang sedang dipilih untuk dibandingkan. */
export function CompareTray() {
  const { ids, remove } = useCompare();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['compare', ids],
    queryFn: () => api.compare(ids),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  if (ids.length === 0 || pathname === '/bandingkan') return null;
  const byId = new Map(q.data?.items.map((i) => [i.id, i]));
  const missing = new Set(q.data?.missingIds);

  return (
    <>
      <div className={s.traySpacer} aria-hidden="true" />
      <aside className={s.tray} aria-label="Kos yang dibandingkan">
        <ul className={s.trayList}>
          {ids.map((id) => {
            const item = byId.get(id);
            const name = item?.name ?? (missing.has(id) ? 'Sudah tidak tayang' : 'Memuat…');
            return (
              <li key={id} className={s.trayItem}>
                <Photo src={item?.coverPhotoUrl ?? null} seed={id} alt={`Foto ${name}`} width={120} className={s.trayPhoto} />
                <span className={s.trayName}>{name}</span>
                <button type="button" className={s.trayRemove} onClick={() => remove(id)}>
                  <span aria-hidden="true">×</span>
                  <span className="visually-hidden">Hapus {name} dari perbandingan</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className={s.trayGo}>
          {ids.length < 2 && <span className={s.trayHint}>Pilih 1 kos lagi</span>}
          <button type="button" className={s.trayButton} disabled={ids.length < 2} onClick={() => navigate('/bandingkan')}>
            Bandingkan ({ids.length}/{COMPARE_MAX})
          </button>
        </div>
      </aside>
    </>
  );
}
