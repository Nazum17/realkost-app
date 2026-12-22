import styles from './Logo.module.css';

/** Ubin tegel kunci: motif lantai kos lama, inti kunyit = "kamar untukmu". */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg className={styles.mark} width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      <rect x="0.75" y="0.75" width="26.5" height="26.5" rx="4" className={styles.tile} />
      <path d="M1 8a7 7 0 0 0 7-7M20 1a7 7 0 0 0 7 7M27 20a7 7 0 0 0-7 7M8 27a7 7 0 0 0-7-7" className={styles.arc} />
      <path d="M14 6.5 21.5 14 14 21.5 6.5 14z" className={styles.lit} />
    </svg>
  );
}

export function Logo({ tone = 'dark' }: { tone?: 'dark' | 'light' }) {
  return (
    <span className={`${styles.logo} ${tone === 'light' ? styles.light : ''}`}>
      <LogoMark />
      <span className={styles.word}>RealKost</span>
    </span>
  );
}
