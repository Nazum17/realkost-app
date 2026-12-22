import { useTheme } from '../lib/theme';
import styles from './ThemeToggle.module.css';

/** Saklar tema terang/gelap di header. Ikon menunjukkan tema yang akan dipilih. */
export function ThemeToggle({ onDark = false }: { onDark?: boolean }) {
  const [theme, setTheme] = useTheme();
  const dark = theme === 'dark';
  const label = dark ? 'Ganti ke tema terang' : 'Ganti ke tema gelap';
  return (
    <button
      type="button"
      className={`${styles.toggle} ${onDark ? styles.onDark : ''}`}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      aria-pressed={dark}
      aria-label="Tema gelap"
      title={label}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className={styles.icon}>
        {dark ? (
          // Matahari: kembali ke terang
          <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="4.2" fill="currentColor" stroke="none" />
            <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
          </g>
        ) : (
          // Bulan sabit: ke gelap
          <path d="M20.2 14.6A8.4 8.4 0 0 1 9.4 3.8a8.4 8.4 0 1 0 10.8 10.8Z" fill="currentColor" />
        )}
      </svg>
    </button>
  );
}
