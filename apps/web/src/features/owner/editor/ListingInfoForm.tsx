import { lazy, Suspense, useId, useState } from 'react';
import { Field } from '../../../components/Field';
import f from '../../../components/form.module.css';
import { ApiError, type Facility, type HouseType, type ListingInput, type OwnerListing } from '../../../lib/api';
import type { LatLng } from '../../../lib/geo';
import styles from '../Owner.module.css';

/** Leaflet hanya diunduh saat editor dibuka. */
const LocationPicker = lazy(() => import('./LocationPicker'));

interface Props {
  initial?: OwnerListing;
  facilities: Facility[];
  submitLabel: string;
  disabled?: boolean;
  onSubmit: (input: ListingInput) => Promise<unknown>;
}

const TYPES: { value: HouseType; hint: string }[] = [
  { value: 'Putra', hint: 'Khusus laki-laki' },
  { value: 'Putri', hint: 'Khusus perempuan' },
  { value: 'Campur', hint: 'Laki-laki & perempuan' },
];

export function ListingInfoForm({ initial, facilities, submitLabel, disabled, onSubmit }: Props) {
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    address: initial?.address ?? '',
    city: initial?.city ?? '',
    district: initial?.district ?? '',
    type: (initial?.type ?? '') as HouseType | '',
    description: initial?.description ?? '',
    rules: initial?.rules ?? '',
    extraInfo: initial?.extraInfo ?? '',
    facilityIds: initial?.facilityIds ?? [],
    deposit: String(initial?.deposit ?? 0),
  });
  const [location, setLocation] = useState<LatLng | null>(initial?.location ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = { desc: useId(), rules: useId(), extra: useId() };
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((s) => ({ ...s, [k]: v }));
  const publicFacilities = facilities.filter((x) => x.type === 'Public');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (form.name.trim().length < 3) local.name = 'Nama kos minimal 3 karakter.';
    if (form.address.trim().length < 5) local.address = 'Tulis alamat lengkap (jalan & nomor).';
    if (form.city.trim().length < 2) local.city = 'Isi kota.';
    if (form.district.trim().length < 2) local.district = 'Isi kecamatan.';
    if (!form.type) local.type = 'Pilih tipe kos.';
    const deposit = Number(form.deposit.replace(/\D/g, '') || 0);
    if (deposit > 100_000_000) local.deposit = 'Deposit maksimal Rp100.000.000.';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    setFormError(null);
    try {
      await onSubmit({
        name: form.name, address: form.address, city: form.city, district: form.district, type: form.type as HouseType,
        description: form.description || null, rules: form.rules || null, extraInfo: form.extraInfo || null, facilityIds: form.facilityIds,
        location, deposit,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors());
        setFormError(err.message);
      } else setFormError('Gagal menyimpan. Coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={f.form} onSubmit={submit} noValidate>
      <fieldset className={styles.fieldset} disabled={disabled || busy}>
        <Field label="Nama kos" value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} maxLength={100} required />
        <Field label="Alamat" value={form.address} onChange={(e) => set('address', e.target.value)} error={errors.address} maxLength={200}
          hint="Nama jalan dan nomor." required />
        <div className={styles.twoCols}>
          <Field label="Kota" value={form.city} onChange={(e) => set('city', e.target.value)} error={errors.city} maxLength={100} required />
          <Field label="Kecamatan" value={form.district} onChange={(e) => set('district', e.target.value)} error={errors.district} maxLength={100} required />
        </div>

        <fieldset className={styles.fieldset}>
          <legend className={f.label}>
            Titik lokasi <span className={f.optional}>(opsional, disarankan)</span>
          </legend>
          <Suspense fallback={<p className={f.hint}>Memuat peta…</p>}>
            <LocationPicker value={location} city={form.city} onChange={setLocation} disabled={disabled || busy} />
          </Suspense>
          {errors.location && <span className={f.error}>{errors.location}</span>}
        </fieldset>

        <div className={f.field} role="radiogroup" aria-labelledby="tipe-kos" aria-describedby={errors.type ? 'tipe-err' : undefined}>
          <span className={f.label} id="tipe-kos">Tipe kos</span>
          <div className={styles.typeChoice}>
            {TYPES.map((t) => (
              <label key={t.value}>
                <input type="radio" name="type" value={t.value} checked={form.type === t.value} onChange={() => set('type', t.value)} />
                <b>{t.value}</b>
                <span>{t.hint}</span>
              </label>
            ))}
          </div>
          {errors.type && <span className={f.error} id="tipe-err">{errors.type}</span>}
        </div>

        <Field label="Deposit (Rp)" inputMode="numeric" value={form.deposit} onChange={(e) => set('deposit', e.target.value.replace(/\D/g, ''))}
          error={errors.deposit} maxLength={9} hint="Dibayar sekali bersama sewa bulan pertama. Isi 0 bila tanpa deposit." />

        <TextArea id={ids.desc} label="Deskripsi" value={form.description} onChange={(v) => set('description', v)} max={5000} rows={5}
          hint="Suasana, akses ke kampus/kantor, dan hal yang membedakan kosmu. Minimal 30 karakter untuk dikirim ke verifikasi." error={errors.description} />
        <TextArea id={ids.rules} label="Aturan kos" value={form.rules} onChange={(v) => set('rules', v)} max={3000} rows={4} optional
          hint="Jam malam, tamu, hewan peliharaan, merokok." error={errors.rules} />
        <TextArea id={ids.extra} label="Informasi penting lain" value={form.extraInfo} onChange={(v) => set('extraInfo', v)} max={3000} rows={3} optional
          hint="Contoh: listrik token per kamar, biaya kebersihan, aturan pengembalian deposit." error={errors.extraInfo} />

        {publicFacilities.length > 0 && (
          <fieldset className={styles.fieldset}>
            <legend className={f.label}>Fasilitas umum</legend>
            <div className={styles.checkGrid}>
              {publicFacilities.map((fac) => (
                <label key={fac.id} className={f.check}>
                  <input
                    type="checkbox"
                    checked={form.facilityIds.includes(fac.id)}
                    onChange={(e) => set('facilityIds', e.target.checked ? [...form.facilityIds, fac.id] : form.facilityIds.filter((x) => x !== fac.id))}
                  />
                  {fac.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </fieldset>

      {formError && <p className={f.alert} role="alert">{formError}</p>}
      {!disabled && (
        <div>
          <button type="submit" className={f.button} disabled={busy}>{busy ? 'Menyimpan…' : submitLabel}</button>
        </div>
      )}
    </form>
  );
}

function TextArea(props: { id: string; label: string; value: string; onChange: (v: string) => void; max: number; rows: number; hint?: string; error?: string; optional?: boolean }) {
  const { id, label, value, onChange, max, rows, hint, error, optional } = props;
  return (
    <div className={f.field}>
      <label className={f.label} htmlFor={id}>
        {label} {optional && <span className={f.optional}>(opsional)</span>}
      </label>
      <textarea id={id} className={`${f.input} ${styles.textarea}`} rows={rows} maxLength={max} value={value}
        onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={`${id}-h`} />
      <span id={`${id}-h`} className={error ? f.error : f.hint}>{error ?? hint}</span>
    </div>
  );
}
