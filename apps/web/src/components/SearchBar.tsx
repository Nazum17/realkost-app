import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Locations } from '../lib/api';
import styles from './SearchBar.module.css';

/**
 * Kolom pencarian utama. Teks lokasi dicocokkan ke kota/kecamatan yang ada di database;
 * bila tidak cocok, dikirim sebagai kata kunci bebas (nama kos / alamat).
 */
export function SearchBar({ locations }: { locations?: Locations }) {
  const navigate = useNavigate();
  const listId = useId();
  const [where, setWhere] = useState('');
  const [type, setType] = useState('');

  const cities = locations?.cities ?? [];
  const districts = cities.flatMap((c) => c.districts.map((d) => ({ city: c.name, name: d.name })));

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const params = new URLSearchParams();
    const term = where.trim();
    const city = cities.find((c) => c.name.toLowerCase() === term.toLowerCase());
    const district = districts.find((d) => d.name.toLowerCase() === term.toLowerCase());
    if (city) params.set('city', city.name);
    else if (district) {
      params.set('city', district.city);
      params.set('district', district.name);
    } else if (term) params.set('q', term);
    if (type) params.set('type', type);
    navigate(`/cari${params.size ? `?${params}` : ''}`);
  }

  return (
    <form className={styles.bar} role="search" onSubmit={onSubmit}>
      <label className={styles.field}>
        <span className={styles.label}>Lokasi</span>
        <input
          value={where}
          onChange={(e) => setWhere(e.target.value)}
          placeholder="Kota, kecamatan, atau nama kos"
          list={listId}
          autoComplete="off"
          maxLength={80}
        />
        <datalist id={listId}>
          {cities.map((c) => (
            <option key={c.name} value={c.name} />
          ))}
          {districts.map((d) => (
            <option key={`${d.city}-${d.name}`} value={d.name} />
          ))}
        </datalist>
      </label>
      <label className={`${styles.field} ${styles.type}`}>
        <span className={styles.label}>Tipe kos</span>
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Semua tipe</option>
          <option value="Putra">Putra</option>
          <option value="Putri">Putri</option>
          <option value="Campur">Campur</option>
        </select>
      </label>
      <button type="submit" className={styles.submit}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.75" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M13 13l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <span>Cari kos</span>
      </button>
    </form>
  );
}
