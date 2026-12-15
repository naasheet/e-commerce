import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { orderQuery } from '../api/queryClient.js';
import LoadState from '../components/LoadState.jsx';
import styles from '../features/orders/orders.module.css';
import { formatDate, statusLabel } from '../features/orders/status.js';
import { formatPrice } from '../utils/money.js';

export default function OrderDetail() {
  const { id } = useParams();
  const result = useQuery(orderQuery(id));
  if (!result.data) return <LoadState query={result} />;
  const { order } = result.data;
  const address = order.shippingAddress;

  return (
    <section>
      <div className={styles.head}>
        <h1>Order {order.id.slice(0, 8)}</h1>
        <span className={styles.status}>{statusLabel(order.status)}</span>
      </div>
      <p className={styles.muted}>
        Placed {formatDate(order.createdAt)} · Total {formatPrice(order.totalPaise)}
        {order.payment?.refundedPaise > 0 && ` · Refunded ${formatPrice(order.payment.refundedPaise)}`}
      </p>

      {order.packages.map((parcel, index) => (
        <article key={parcel.id} className={styles.card}>
          <div className={styles.head}>
            <strong>
              Package {index + 1} of {order.packages.length} · <Link to={`/stores/${parcel.storeSlug}`}>{parcel.storeName}</Link>
            </strong>
            <span className={styles.status}>{statusLabel(parcel.status)}</span>
          </div>
          {parcel.trackingNumber && <p>Tracking number: {parcel.trackingNumber}</p>}
          <ul>
            {parcel.items.map((item) => (
              <li key={item.productId}>
                <Link to={`/products/${item.slug}`}>{item.title}</Link> × {item.qty} · {formatPrice(item.unitPricePaise * item.qty)}
              </li>
            ))}
          </ul>
        </article>
      ))}

      <article className={styles.card}>
        <strong>Deliver to</strong>
        <p>
          {address.name}, {address.phone}
          <br />
          {address.line1}
          {address.line2 && `, ${address.line2}`}
          <br />
          {address.city}, {address.state} {address.pincode}
        </p>
      </article>

      <h2>History</h2>
      <ul>
        {order.events.map((event) => (
          <li key={`${event.createdAt}-${event.note}`}>
            {formatDate(event.createdAt)} · {statusLabel(event.status)}
            {event.note && ` · ${event.note}`}
          </li>
        ))}
      </ul>
      <p>
        <Link to="/orders">All orders</Link>
      </p>
    </section>
  );
}
