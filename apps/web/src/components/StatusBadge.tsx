import type { Tone } from '../lib/labels';
import styles from './StatusBadge.module.css';

export function StatusBadge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  return <span className={`${styles.badge} ${styles[tone]}`}>{label}</span>;
}
