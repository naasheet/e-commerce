import { useEffect } from 'react';
import { formatDuration, useCountdown } from '../../hooks/useCountdown.js';
import styles from '../cart/cart.module.css';

export default function HoldBanner({ hold, pending, onExtend, onCancel, onExpired }) {
  const left = useCountdown(hold.secondsRemaining, hold);

  useEffect(() => {
    if (left === 0) onExpired();
  }, [left, onExpired]);

  return (
    <div className={styles.banner}>
      <span>
        Items reserved for you for <strong role="timer">{formatDuration(left)}</strong>
      </span>
      <span className={styles.actions}>
        <button type="button" disabled={pending || !hold.canExtend} onClick={onExtend}>
          {hold.canExtend ? 'Extend once' : 'Already extended'}
        </button>
        <button type="button" disabled={pending} onClick={onCancel}>
          Cancel checkout
        </button>
      </span>
    </div>
  );
}
