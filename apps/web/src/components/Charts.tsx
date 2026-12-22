import { formatRupiah, formatShortRupiah } from '../lib/format';
import styles from './Charts.module.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return `${MONTHS[m - 1]} ${String(y).slice(2)}`;
};

/** Pembulatan ke atas ke angka "rapi" untuk sumbu Y. */
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

export interface BarDatum { month: string; billed: number; settled: number }

/**
 * Batang bulanan menurut bulan jatuh tempo: total tagihan (latar) vs bagian yang sudah lunas (isi). SVG buatan sendiri, tanpa pustaka grafik.
 * Tabel tersembunyi menyediakan angka yang sama untuk pembaca layar.
 */
export function MonthlyBars({ data, caption }: { data: BarDatum[]; caption: string }) {
  const W = 640;
  const H = 220;
  const pad = { l: 52, r: 8, t: 10, b: 28 };
  const max = niceMax(Math.max(...data.map((d) => Math.max(d.billed, d.settled)), 0));
  const bw = (W - pad.l - pad.r) / Math.max(data.length, 1);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, 0.5, 1].map((k) => k * max);

  return (
    <figure className={styles.figure}>
      <svg viewBox={`0 0 ${W} ${H}`} className={styles.svg} role="img" aria-label={caption}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={styles.grid} />
            <text x={pad.l - 8} y={y(t) + 4} className={styles.axis} textAnchor="end">{t === 0 ? '0' : formatShortRupiah(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + i * bw;
          const inner = Math.min(bw * 0.62, 46);
          const cx = x + (bw - inner) / 2;
          return (
            <g key={d.month}>
              <title>{`${monthLabel(d.month)}: ditagih ${formatRupiah(d.billed)}, sudah lunas ${formatRupiah(d.settled)}`}</title>
              <rect x={cx} y={y(d.billed)} width={inner} height={Math.max(0, y(0) - y(d.billed))} rx={3} className={styles.billed} />
              <rect x={cx + inner * 0.18} y={y(d.settled)} width={inner * 0.64} height={Math.max(0, y(0) - y(d.settled))} rx={3} className={styles.collected} />
              <text x={x + bw / 2} y={H - 8} className={styles.axis} textAnchor="middle">{monthLabel(d.month)}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className={styles.legend}>
        <span><i className={styles.keyCollected} /> Sudah lunas</span>
        <span><i className={styles.keyBilled} /> Total tagihan</span>
      </figcaption>
      {/* Dibungkus div: elemen <table> tidak terpotong overflow:hidden, jadi lebarnya melebarkan halaman di HP. */}
      <div className="visually-hidden">
        <table>
          <caption>{caption}</caption>
          <thead><tr><th>Bulan</th><th>Ditagih</th><th>Sudah lunas</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.month}><td>{monthLabel(d.month)}</td><td>{formatRupiah(d.billed)}</td><td>{formatRupiah(d.settled)}</td></tr>)}</tbody>
        </table>
      </div>
    </figure>
  );
}

export interface DonutPart { key: string; label: string; value: number; tone: 'bottle' | 'kunyit' | 'leaf' | 'bata' }

/** Donat komposisi kamar; angka di tengah = okupansi. */
export function RoomDonut({ parts, center, sub }: { parts: DonutPart[]; center: string; sub: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const R = 52;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className={styles.donutWrap}>
      <svg viewBox="0 0 140 140" className={styles.donut} role="img" aria-label={`${center} ${sub}`}>
        <circle cx="70" cy="70" r={R} className={styles.donutTrack} />
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => {
          const len = (p.value / total) * C;
          const el = (
            <circle key={p.key} cx="70" cy="70" r={R} className={styles[`seg_${p.tone}`]}
              strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset} transform="rotate(-90 70 70)">
              <title>{`${p.label}: ${p.value}`}</title>
            </circle>
          );
          offset += len;
          return el;
        })}
        <text x="70" y="68" textAnchor="middle" className={styles.donutBig}>{center}</text>
        <text x="70" y="86" textAnchor="middle" className={styles.donutSmall}>{sub}</text>
      </svg>
      <ul className={styles.donutLegend}>
        {parts.map((p) => (
          <li key={p.key}><i className={styles[`key_${p.tone}`]} />{p.label}<b className="num">{p.value}</b></li>
        ))}
      </ul>
    </div>
  );
}
