import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../../api/client.js';
import { keys } from '../../api/keys.js';
import styles from '../../components/Form.module.css';
import { useAuth } from '../../context/AuthContext.jsx';
import { useCart } from '../../context/CartContext.jsx';
import { useForm } from '../../hooks/useForm.js';
import { formatPrice } from '../../utils/money.js';
import { describeError } from '../cart/messages.js';
import AddressFields from './AddressFields.jsx';
import { openCheckout } from './razorpay.js';
import { validateAddress } from './validation.js';

const START_AGAIN = ['ORDER_CANCELLED', 'RESERVATION_REQUIRED'];

export default function PaymentForm({ totalPaise, onPaying }) {
  const { user } = useAuth();
  const { reload } = useCart();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // The same key is sent again on a retry, so a retry cannot create a second order.
  const key = useRef(crypto.randomUUID());

  const placeOrder = (shippingAddress) =>
    apiFetch('/orders', { method: 'POST', body: { shippingAddress }, headers: { 'idempotency-key': key.current } });

  const { errors, serverError, pending, handleSubmit } = useForm(validateAddress, async ({ line2, ...values }) => {
    const address = { ...values, ...(line2 && { line2 }) };
    onPaying(true);
    try {
      let order;
      try {
        order = await placeOrder(address);
      } catch (error) {
        if (!START_AGAIN.includes(error.code)) throw error;
        // The earlier order or hold lapsed: reserve again and make a new order.
        await apiFetch('/checkout/start', { method: 'POST' });
        key.current = crypto.randomUUID();
        order = await placeOrder(address);
      }

      if (order.status === 'pending_payment') {
        const payment = await openCheckout(order);
        try {
          await apiFetch('/payments/verify', { method: 'POST', body: payment });
        } catch (error) {
          if (error.code === 'INVALID_SIGNATURE') throw error;
          // The money may well have been taken; the server confirms it on its own.
        }
      }
      await reload();
      queryClient.invalidateQueries({ queryKey: keys.orders.all });
      navigate(`/orders/${order.orderId}/success`);
    } catch (error) {
      onPaying(false);
      throw new Error(describeError(error));
    }
  });

  return (
    <div className={styles.card}>
      <h2>Shipping address</h2>
      {serverError && (
        <p role="alert" className={styles.banner}>
          {serverError}
        </p>
      )}
      <form onSubmit={handleSubmit} noValidate>
        <AddressFields user={user} errors={errors} />
        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? 'Processing…' : `Pay ${formatPrice(totalPaise)}`}
        </button>
      </form>
    </div>
  );
}
