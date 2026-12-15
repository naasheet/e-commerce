import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { apiFetch } from '../../api/client.js';
import { keys } from '../../api/keys.js';
import { get } from '../../api/queryClient.js';
import LoadState from '../../components/LoadState.jsx';
import Pagination from '../../components/Pagination.jsx';
import { formatPrice } from '../../utils/money.js';
import styles from '../orders/orders.module.css';
import { formatDate, statusLabel } from '../orders/status.js';
import { useSellerChanged } from './useSellerChanged.js';

const NEXT = {
  paid: { status: 'processing', label: 'Start processing' },
  processing: { status: 'shipped', label: 'Mark shipped' },
  shipped: { status: 'delivered', label: 'Mark delivered' },
};

function SellerOrder({ order }) {
  const onChanged = useSellerChanged();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const next = NEXT[order.status];

  async function advance(event) {
    event.preventDefault();
    const trackingNumber = event.currentTarget.tracking?.value.trim();
    if (next.status === 'shipped' && !trackingNumber) return setError('Enter the tracking number');
    setPending(true);
    setError('');
    try {
      await apiFetch(`/seller/orders/${order.id}`, {
        method: 'PATCH',
        body: { status: next.status, ...(trackingNumber && { trackingNumber }) },
      });
      onChanged();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  const address = order.shippingAddress;
  return (
    <article className={styles.card}>
      <div className={styles.head}>
        <strong>Order {order.orderId.slice(0, 8)}</strong>
        <span className={styles.status}>{statusLabel(order.status)}</span>
      </div>
      <p className={styles.muted}>{formatDate(order.createdAt)}</p>
      <ul>
        {order.items.map((item) => (
          <li key={item.title}>
            {item.title} × {item.qty}
          </li>
        ))}
      </ul>
      <p className={styles.muted}>
        Ship to {address.name}, {address.line1}, {address.city} {address.pincode} · {address.phone}
      </p>
      <p>
        {formatPrice(order.subtotalPaise)} sold · {formatPrice(order.commissionPaise)} commission ·{' '}
        <strong>{formatPrice(order.payoutPaise)} payout</strong>
      </p>
      {order.trackingNumber && <p>Tracking number: {order.trackingNumber}</p>}
      {next && (
        <form onSubmit={advance}>
          {next.status === 'shipped' && <input name="tracking" placeholder="Tracking number" aria-label="Tracking number" maxLength={60} />}{' '}
          <button type="submit" disabled={pending}>
            {next.label}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

export default function SellerOrders({ cursor, onPage }) {
  const result = useQuery({
    queryKey: keys.seller.orders(cursor),
    queryFn: get(`/seller/orders${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
  });
  if (!result.data) return <LoadState query={result} />;
  const { items, nextCursor } = result.data;

  return (
    <>
      {items.length === 0 && <p>No orders yet.</p>}
      {items.map((order) => (
        <SellerOrder key={order.id} order={order} />
      ))}
      <Pagination cursor={cursor} nextCursor={nextCursor} onChange={onPage} />
    </>
  );
}
