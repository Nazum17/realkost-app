import { useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { Field } from '../../../components/Field';
import f from '../../../components/form.module.css';
import { StatusBadge } from '../../../components/StatusBadge';
import { api, ApiError, type Facility, type OwnerListing, type OwnerRoom, type RoomInput, type RoomStatus } from '../../../lib/api';
import { formatRupiah } from '../../../lib/format';
import { OCCUPANCY, occupancyPeriod, ROOM_STATUS } from '../../../lib/labels';
import d from '../../dashboard/Dashboard.module.css';
import styles from '../Owner.module.css';

interface Props {
  listing: OwnerListing;
  facilities: Facility[];
  onChange: (next: OwnerListing, message?: string) => void;
}

export function RoomManager({ listing, facilities, onChange }: Props) {
  const [editing, setEditing] = useState<OwnerRoom | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = new Map(facilities.map((x) => [x.id, x.name]));
  const locked = listing.status === 'suspended';

  async function remove(room: OwnerRoom) {
    if (!window.confirm(`Hapus kamar ${room.number}? Riwayat booking kamar ini tetap tersimpan.`)) return;
    setError(null);
    try {
      onChange((await api.owner.deleteRoom(listing.id, room.id)).listing, `Kamar ${room.number} dihapus.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus kamar.');
    }
  }

  return (
    <div className={styles.rooms}>
      <p className={styles.sectionHint}>
        Harga dan status kamar bisa diubah kapan saja tanpa verifikasi ulang. Kamar yang sedang ditempati atau sudah dibayar penyewa tidak bisa ditutup atau dihapus.
      </p>
      {listing.rooms.length === 0 ? (
        <div className={d.empty}>
          <p>Belum ada kamar. Tambahkan minimal satu kamar beserta harganya.</p>
        </div>
      ) : (
        <div className={`${d.tableWrap} ${styles.roomWrap}`}>
          <table className={`${d.table} ${styles.roomTable}`}>
            <thead>
              <tr>
                <th>Kamar</th>
                <th>Fasilitas</th>
                <th>Status</th>
                <th className={d.right}>Harga / bulan</th>
                <th><span className="visually-hidden">Aksi</span></th>
              </tr>
            </thead>
            <tbody>
              {listing.rooms.map((r) => (
                <tr key={r.id}>
                  <td>
                    <b>{r.number}</b>{r.type && <span className={styles.roomType}>{r.type}</span>}
                    <small>
                      {[r.floor != null && `Lantai ${r.floor}`, r.size, `maks. ${r.maxOccupancy} orang`, r.minRentMonths > 1 && `min. ${r.minRentMonths} bulan`]
                        .filter(Boolean).join(', ')}
                    </small>
                  </td>
                  <td data-label="Fasilitas">{r.facilityIds.length ? r.facilityIds.map((id) => name.get(id) ?? id).join(', ') : <small>Belum diisi</small>}</td>
                  <td data-label="Status">
                    <span className={styles.occCell}>
                      <StatusBadge {...(r.occupancy ? OCCUPANCY[r.occupancy.state] : ROOM_STATUS[r.status])} />
                      {r.occupancy?.tenantName && <small>{r.occupancy.state === 'occupied' ? 'Penghuni' : 'Penyewa'}: {r.occupancy.tenantName}</small>}
                      {occupancyPeriod(r.occupancy) && <small>{occupancyPeriod(r.occupancy)}</small>}
                      {r.occupancy?.state === 'reserved' && <small>{r.occupancy.bookingStatus === 'AwaitingPayment' ? 'Menunggu pembayaran' : 'Sudah dibayar'}</small>}
                      {(r.occupancy?.pendingRequests ?? 0) > 0 && <small>{r.occupancy!.pendingRequests} pengajuan menunggu keputusan (belum terisi)</small>}
                    </span>
                  </td>
                  <td className={d.right} data-label="Harga / bulan">{formatRupiah(r.monthlyPrice)}</td>
                  <td>
                    <div className={d.rowActions}>
                      <button type="button" className={`${f.buttonGhost} ${f.small}`} onClick={() => setEditing(r)}>Ubah</button>
                      {!locked && (
                        <button type="button" className={`${f.buttonDanger} ${f.small}`} onClick={() => remove(r)}>Hapus</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <p className={f.alert} role="alert">{error}</p>}
      {!locked && (
        <div>
          <button type="button" className={f.buttonGhost} onClick={() => setEditing('new')}>Tambah kamar</button>
        </div>
      )}

      <Dialog open={editing !== null} title={editing === 'new' ? 'Tambah kamar' : `Ubah kamar ${editing?.number ?? ''}`} onClose={() => setEditing(null)}>
        {editing !== null && (
          <RoomForm
            key={editing === 'new' ? 'new' : editing.id}
            room={editing === 'new' ? null : editing}
            facilities={facilities}
            onCancel={() => setEditing(null)}
            onSave={async (input) => {
              const res = editing === 'new'
                ? await api.owner.createRoom(listing.id, input)
                : await api.owner.updateRoom(listing.id, editing.id, input);
              onChange(res.listing, editing === 'new' ? `Kamar ${input.number} ditambahkan.` : `Kamar ${input.number} diperbarui.`);
              setEditing(null);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

function RoomForm({ room, facilities, onSave, onCancel }: { room: OwnerRoom | null; facilities: Facility[]; onSave: (r: RoomInput) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState({
    number: room?.number ?? '',
    type: room?.type ?? '',
    floor: room?.floor?.toString() ?? '',
    size: room?.size ?? '',
    maxOccupancy: String(room?.maxOccupancy ?? 1),
    monthlyPrice: room ? String(room.monthlyPrice) : '',
    minRentMonths: String(room?.minRentMonths ?? 1),
    status: room?.status ?? ('Available' as RoomStatus),
    notes: room?.notes ?? '',
    facilityIds: room?.facilityIds ?? [],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v, value: string | string[]) => setV((s) => ({ ...s, [k]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const price = Number(v.monthlyPrice.replace(/\D/g, ''));
    const local: Record<string, string> = {};
    if (!v.number.trim()) local.number = 'Isi nomor atau nama kamar.';
    if (!price || price < 50_000) local.monthlyPrice = 'Harga minimal Rp50.000.';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    setFormError(null);
    try {
      await onSave({
        number: v.number.trim(),
        type: v.type.trim() || null,
        floor: v.floor === '' ? null : Number(v.floor),
        size: v.size.trim() || null,
        maxOccupancy: Number(v.maxOccupancy),
        monthlyPrice: price,
        minRentMonths: Number(v.minRentMonths),
        status: v.status,
        notes: v.notes.trim() || null,
        facilityIds: v.facilityIds,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = err.fieldErrors();
        if (err.code === 'ROOM_NUMBER_TAKEN') fe.number = err.message;
        setErrors(fe);
        setFormError(err.message);
      } else setFormError('Gagal menyimpan kamar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={f.form} onSubmit={submit} noValidate>
      <div className={styles.twoCols}>
        <Field label="Nomor kamar" value={v.number} onChange={(e) => set('number', e.target.value)} error={errors.number} maxLength={20} placeholder="A1" />
        <Field label="Lantai" type="number" inputMode="numeric" value={v.floor} onChange={(e) => set('floor', e.target.value)} optional min={-5} max={100} />
      </div>
      <label className={f.field}>
        <span className={f.label}>Tipe kamar <span className={f.optional}>(opsional, untuk statistik per tipe)</span></span>
        <input className={f.input} list="room-type-options" value={v.type} maxLength={40} onChange={(e) => set('type', e.target.value)} placeholder="Kamar AC" />
        <datalist id="room-type-options">
          <option value="Kamar AC" /><option value="Kamar Non-AC" /><option value="Kamar Mandi Dalam" /><option value="Kamar Mandi Luar" />
        </datalist>
      </label>
      <div className={styles.twoCols}>
        <Field label="Harga per bulan (Rp)" inputMode="numeric" value={v.monthlyPrice} onChange={(e) => set('monthlyPrice', e.target.value)}
          error={errors.monthlyPrice} hint={Number(v.monthlyPrice) ? formatRupiah(Number(v.monthlyPrice.replace(/\D/g, ''))) : undefined} />
        <Field label="Ukuran" value={v.size} onChange={(e) => set('size', e.target.value)} optional maxLength={20} placeholder="3x4 m" />
      </div>
      <div className={styles.threeCols}>
        <label className={f.field}>
          <span className={f.label}>Kapasitas</span>
          <select className={f.input} value={v.maxOccupancy} onChange={(e) => set('maxOccupancy', e.target.value)}>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} orang</option>)}
          </select>
        </label>
        <label className={f.field}>
          <span className={f.label}>Sewa minimal</span>
          <select className={f.input} value={v.minRentMonths} onChange={(e) => set('minRentMonths', e.target.value)}>
            {[1, 2, 3, 6, 12].map((n) => <option key={n} value={n}>{n} bulan</option>)}
          </select>
        </label>
        <label className={f.field}>
          <span className={f.label}>Status</span>
          <select className={f.input} value={v.status} onChange={(e) => set('status', e.target.value)}>
            <option value="Available">Kosong, bisa dipesan</option>
            <option value="Occupied">Ditempati (ditandai manual)</option>
            <option value="Unavailable">Ditutup sementara</option>
          </select>
        </label>
      </div>
      {facilities.length > 0 && (
        <fieldset className={styles.fieldset}>
          <legend className={f.label}>Fasilitas kamar</legend>
          <div className={styles.checkGrid}>
            {facilities.map((fac) => (
              <label key={fac.id} className={f.check}>
                <input type="checkbox" checked={v.facilityIds.includes(fac.id)}
                  onChange={(e) => set('facilityIds', e.target.checked ? [...v.facilityIds, fac.id] : v.facilityIds.filter((x) => x !== fac.id))} />
                {fac.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label className={f.field}>
        <span className={f.label}>Catatan kamar <span className={f.optional}>(opsional)</span></span>
        <textarea className={`${f.input} ${styles.textarea}`} rows={2} maxLength={1000} value={v.notes} onChange={(e) => set('notes', e.target.value)} />
      </label>
      {formError && <p className={f.alert} role="alert">{formError}</p>}
      <div className={styles.dialogActions}>
        <button type="button" className={f.buttonGhost} onClick={onCancel} disabled={busy}>Batal</button>
        <button type="submit" className={f.button} disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan kamar'}</button>
      </div>
    </form>
  );
}
