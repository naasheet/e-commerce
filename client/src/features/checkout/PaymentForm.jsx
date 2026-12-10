import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../../api/client.js';
import styles from '../../components/Form.module.css';
import FormField from '../../components/FormField.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useCart } from '../../context/CartContext.jsx';
import { useForm } from '../../hooks/useForm.js';
import { formatPrice } from '../../utils/money.js';
import { describeError } from '../cart/messages.js';
import { openCheckout } from './razorpay.js';
import { validateAddress } from './validation.js';

const START_AGAIN = ['ORDER_CANCELLED', 'RESERVATION_REQUIRED'];

export default function PaymentForm({ totalPaise, onPaying }) {
  const { user } = useAuth();
  const { reload } = useCart();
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
        <FormField label="Full name" name="name" autoComplete="name" defaultValue={user.name} error={errors.name} />
        <FormField label="Mobile number" name="phone" type="tel" autoComplete="tel" defaultValue={user.phone ?? ''} error={errors.phone} />
        <FormField label="Address" name="line1" autoComplete="address-line1" error={errors.line1} />
        <FormField label="Landmark or area (optional)" name="line2" autoComplete="address-line2" />
        <FormField label="City" name="city" autoComplete="address-level2" error={errors.city} />
        <FormField label="State" name="state" autoComplete="address-level1" error={errors.state} />
        <FormField label="PIN code" name="pincode" inputMode="numeric" maxLength={6} autoComplete="postal-code" error={errors.pincode} />
        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? 'Processing…' : `Pay ${formatPrice(totalPaise)}`}
        </button>
      </form>
    </div>
  );
}
