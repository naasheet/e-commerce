import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { orderQuery } from '../api/queryClient.js';
import LoadState from '../components/LoadState.jsx';
import { formatPrice } from '../utils/money.js';

export default function OrderSuccess() {
  const { id } = useParams();
  const result = useQuery(orderQuery(id));
  if (!result.data) return <LoadState query={result} />;
  const { order } = result.data;

  if (order.status === 'pending_payment') {
    return (
      <section>
        <h1>Confirming your payment</h1>
        <p>This can take a few minutes. You do not need to pay again.</p>
        <button type="button" onClick={() => result.refetch()}>
          Check again
        </button>{' '}
        <Link to="/orders">My orders</Link>
      </section>
    );
  }
  if (order.status === 'cancelled') {
    return (
      <section>
        <h1>Order not completed</h1>
        <p>
          This order was cancelled. If money was taken, it will be refunded. <Link to={`/orders/${id}`}>See details</Link>
        </p>
      </section>
    );
  }
  return (
    <section>
      <h1>Thank you, your order is placed</h1>
      <p>
        {formatPrice(order.totalPaise)} paid. Your order arrives in {order.packages.length} package
        {order.packages.length === 1 ? '' : 's'}.
      </p>
      <p>
        <Link to={`/orders/${id}`}>Track order</Link> · <Link to="/products">Continue shopping</Link>
      </p>
    </section>
  );
}
