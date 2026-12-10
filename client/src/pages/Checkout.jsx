import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiFetch } from '../api/client.js';
import { useCart } from '../context/CartContext.jsx';
import { describeError, describeShortage } from '../features/cart/messages.js';
import styles from '../features/cart/cart.module.css';
import HoldBanner from '../features/checkout/HoldBanner.jsx';
import PaymentForm from '../features/checkout/PaymentForm.jsx';
import { formatPrice } from '../utils/money.js';

export default function Checkout() {
  const { ready, reload } = useCart();
  const navigate = useNavigate();
  const [state, setState] = useState({ phase: 'starting' });
  const [pending, setPending] = useState(false);
  // While the payment window is open the server keeps the items, so the countdown is put away.
  const [paying, setPaying] = useState(false);

  const start = useCallback(async () => {
    setState({ phase: 'starting' });
    try {
      setState({ phase: 'held', hold: await apiFetch('/checkout/start', { method: 'POST' }) });
    } catch (error) {
      setState({ phase: 'failed', error });
    }
  }, []);

  // Wait for the cart, which may still be merging what was added before login.
  useEffect(() => {
    if (ready) start();
  }, [ready, start]);

  const expire = useCallback(() => {
    setState({ phase: 'expired' });
    reload();
  }, [reload]);

  async function onPaying(active) {
    setPaying(active);
    if (active) return;
    // The deadline moved when the order was placed; fetch it without losing the typed address.
    try {
      const hold = await apiFetch('/checkout/start', { method: 'POST' });
      setState({ phase: 'held', hold });
    } catch (error) {
      setState((s) => ({ ...s, notice: describeError(error) }));
    }
  }

  async function extend() {
    setPending(true);
    try {
      setState({ phase: 'held', hold: await apiFetch('/checkout/extend', { method: 'POST' }) });
    } catch (error) {
      setState((s) => ({ ...s, notice: describeError(error) }));
    } finally {
      setPending(false);
    }
  }

  async function cancel() {
    setPending(true);
    try {
      await apiFetch('/checkout/cancel', { method: 'POST' });
      await reload();
      navigate('/cart');
    } catch (error) {
      setState((s) => ({ ...s, notice: describeError(error) }));
      setPending(false);
    }
  }

  const back = <Link to="/cart">Back to cart</Link>;

  if (state.phase === 'starting') return <p>Reserving your items…</p>;

  if (state.phase === 'expired') {
    return (
      <section>
        <h1>Your reservation expired</h1>
        <p role="alert">The items are no longer held for you. They may still be available.</p>
        <button type="button" className={styles.primary} onClick={start}>
          Reserve again
        </button>{' '}
        {back}
      </section>
    );
  }

  if (state.phase === 'failed') {
    const short = state.error.details?.items;
    return (
      <section>
        <h1>{short ? 'Some items could not be reserved' : 'Checkout could not start'}</h1>
        {short ? (
          <ul role="alert">
            {short.map((item) => (
              <li key={item.productId}>{describeShortage(item)}</li>
            ))}
          </ul>
        ) : (
          <p role="alert">{state.error.message}</p>
        )}
        {back}
      </section>
    );
  }

  const { cart } = state.hold;
  return (
    <section>
      <h1>Checkout</h1>
      {!paying && <HoldBanner hold={state.hold} pending={pending} onExtend={extend} onCancel={cancel} onExpired={expire} />}
      {state.notice && (
        <p role="alert" className={styles.warn}>
          {state.notice}
        </p>
      )}
      <div className={styles.summary}>
        <dl>
          {cart.items.map((line) => (
            <div key={line.productId} style={{ display: 'contents' }}>
              <dt>
                {line.title} × {line.qty}
              </dt>
              <dd>{formatPrice(line.lineTotalPaise)}</dd>
            </div>
          ))}
          <dt>
            <strong>Total</strong>
          </dt>
          <dd>
            <strong>{formatPrice(cart.subtotalPaise)}</strong>
          </dd>
        </dl>
      </div>
      <PaymentForm totalPaise={cart.subtotalPaise} onPaying={onPaying} />
      <p>{back}</p>
    </section>
  );
}
