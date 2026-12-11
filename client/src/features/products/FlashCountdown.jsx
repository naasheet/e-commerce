import { formatDuration, useCountdown } from '../../hooks/useCountdown.js';
import styles from './products.module.css';

export default function FlashCountdown({ sale }) {
  const left = useCountdown(sale.secondsRemaining, sale.endsAt);
  if (left === 0) return <span className={styles.countdown}>Sale ended</span>;
  return (
    <span className={styles.countdown}>
      {sale.remaining > 0 ? 'Ends in ' : 'All claimed · ends in '}
      {formatDuration(left)}
    </span>
  );
}
