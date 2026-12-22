import type { Booking } from '../../lib/api';
import { ACTOR, BOOKING_STATUS } from '../../lib/labels';
import styles from './Booking.module.css';

const time = (iso: string) =>
  new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Riwayat status booking (urutan kejadian dari server, tidak bisa diubah siapa pun). */
export function BookingTimeline({ events }: { events: NonNullable<Booking['events']> }) {
  return (
    <ol className={styles.timeline}>
      {events.map((e) => (
        <li key={e.id} className={styles[`tone_${BOOKING_STATUS[e.to]?.tone ?? 'neutral'}`]}>
          <b>{BOOKING_STATUS[e.to]?.label ?? e.to}</b>
          <span className={styles.timelineMeta}>
            <time dateTime={e.at}>{time(e.at)}</time>, oleh {ACTOR[e.by]?.toLowerCase() ?? e.by}
          </span>
          {e.note && <p>{e.note}</p>}
        </li>
      ))}
    </ol>
  );
}
