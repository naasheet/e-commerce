import { Link, useSearchParams } from 'react-router-dom';
import LoadState from '../components/LoadState.jsx';
import Pagination from '../components/Pagination.jsx';
import styles from '../features/orders/orders.module.css';
import { formatDate, statusLabel } from '../features/orders/status.js';
import { useApi } from '../hooks/useApi.js';
import { formatPrice } from '../utils/money.js';

export default function Orders() {
  const [searchParams, setSearchParams] = useSearchParams();
  const result = useApi(`/orders?page=${searchParams.get('page') ?? 1}`);
  if (!result.data) return <LoadState {...result} />;
  const { items, page, totalPages } = result.data;

  return (
    <section>
      <h1>My orders</h1>
      {items.length === 0 && (
        <p>
          No orders yet. <Link to="/products">Browse products</Link>
        </p>
      )}
      {items.map((order) => (
        <article key={order.id} className={styles.card}>
          <div className={styles.head}>
            <Link to={`/orders/${order.id}`}>Order {order.id.slice(0, 8)}</Link>
            <span className={styles.status}>{statusLabel(order.status)}</span>
          </div>
          <p className={styles.muted}>
            {formatDate(order.createdAt)} · {order.itemCount} item{order.itemCount === 1 ? '' : 's'} ·{' '}
            {formatPrice(order.totalPaise)}
          </p>
        </article>
      ))}
      <Pagination page={page} totalPages={totalPages} onChange={(next) => setSearchParams({ page: next })} />
    </section>
  );
}
