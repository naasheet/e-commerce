import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCart } from '../../context/CartContext.jsx';
import { formatDuration, useCountdown } from '../../hooks/useCountdown.js';
import { formatPrice } from '../../utils/money.js';
import { MAX_QTY } from './guestCart.js';
import { describeError } from './messages.js';
import styles from './cart.module.css';

function HoldTimer({ line, onExpired }) {
  const left = useCountdown(line.holdSecondsRemaining, line);
  if (left > 0) return <p className={styles.ok}>Flash price reserved for {formatDuration(left)}</p>;
  return (
    <p className={styles.warn}>
      Your hold has expired.{' '}
      <button type="button" onClick={onExpired}>
        Check again
      </button>
    </p>
  );
}

export default function CartLine({ line }) {
  const { setQty, remove, reload } = useCart();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function change(action) {
    setPending(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setPending(false);
    }
  }

  const step = (qty) => change(() => setQty(line.productId, qty));

  return (
    <li className={styles.line}>
      {line.image ? <img src={line.image} alt="" /> : <div />}
      <div>
        {line.slug ? <Link to={`/products/${line.slug}`}>{line.title}</Link> : <span>{line.title}</span>}
        {line.unitPricePaise > 0 && (
          <p>
            {formatPrice(line.unitPricePaise)}{' '}
            {line.mrpPaise > line.unitPricePaise && <s>{formatPrice(line.mrpPaise)}</s>}
          </p>
        )}
        {line.holdSecondsRemaining !== null && <HoldTimer line={line} onExpired={reload} />}
        {line.warnings.map((w) => (
          <p key={w.code} className={styles.warn}>
            {w.message}
          </p>
        ))}
        {error && (
          <p role="alert" className={styles.warn}>
            {error}
          </p>
        )}
        <div className={styles.qty}>
          <button type="button" aria-label={`Fewer of ${line.title}`} disabled={pending || line.qty <= 1} onClick={() => step(line.qty - 1)}>
            −
          </button>
          <span aria-label="Quantity">{line.qty}</span>
          <button type="button" aria-label={`More of ${line.title}`} disabled={pending || line.qty >= MAX_QTY} onClick={() => step(line.qty + 1)}>
            +
          </button>
          <button type="button" disabled={pending} onClick={() => change(() => remove(line.productId))}>
            Remove
          </button>
        </div>
      </div>
      <strong>{line.purchasable ? formatPrice(line.lineTotalPaise) : '—'}</strong>
    </li>
  );
}
