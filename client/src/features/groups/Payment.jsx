import { useState } from 'react';
import { apiFetch } from '../../api/client.js';
import { formatDuration, useCountdown } from '../../hooks/useCountdown.js';
import { formatPrice } from '../../utils/money.js';
import { describeError } from '../cart/messages.js';
import { openCheckout } from '../checkout/razorpay.js';
import styles from './groups.module.css';

/** The deadline, and this member's own payment button. */
export default function Payment({ group, onDone }) {
  const left = useCountdown(group.secondsRemaining, group.paymentDeadline);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const me = group.members.find((m) => m.userId === group.you);

  async function pay() {
    setPending(true);
    setMessage('');
    try {
      const order = await apiFetch(`/group-carts/${group.id}/pay`, { method: 'POST' });
      const payment = await openCheckout(order);
      await apiFetch('/payments/verify', { method: 'POST', body: payment });
    } catch (error) {
      setMessage(describeError(error));
    } finally {
      setPending(false);
      onDone();
    }
  }

  return (
    <div className={styles.banner}>
      <span>
        {left > 0 ? (
          <>
            Everyone must pay within <strong role="timer">{formatDuration(left)}</strong>
          </>
        ) : (
          'Time is up. Closing the group order…'
        )}
      </span>
      {me.paymentStatus === 'captured' && <span>Your share is paid. Waiting for the others.</span>}
      {me.paymentStatus && me.paymentStatus !== 'captured' && left > 0 && (
        <button type="button" className={styles.primary} disabled={pending} onClick={pay}>
          Pay {formatPrice(me.duePaise)}
        </button>
      )}
      {message && (
        <p role="alert" className={styles.warn}>
          {message}
        </p>
      )}
    </div>
  );
}
