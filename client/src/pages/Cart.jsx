import { Link, useNavigate } from 'react-router-dom';
import LoadState from '../components/LoadState.jsx';
import { useCart } from '../context/CartContext.jsx';
import CartLine from '../features/cart/CartLine.jsx';
import styles from '../features/cart/cart.module.css';
import { formatPrice } from '../utils/money.js';

export default function Cart() {
  const { cart, error, skipped, reload } = useCart();
  const navigate = useNavigate();
  if (!cart) return <LoadState loading={!error} error={error} reload={reload} />;

  if (cart.items.length === 0) {
    return (
      <section>
        <h1>Your cart</h1>
        <p>
          Your cart is empty. <Link to="/products">Browse products</Link> or <Link to="/groups">shop together</Link>.
        </p>
      </section>
    );
  }

  const blocked = cart.items.some((line) => !line.purchasable);

  return (
    <section>
      <h1>Your cart</h1>
      <p>
        <Link to="/groups">Shop together</Link>: build a cart with friends and split the bill.
      </p>
      {skipped.length > 0 && <p className={styles.warn}>Some items from before you logged in could not be added.</p>}
      <div className={styles.layout}>
        <ul className={styles.lines}>
          {cart.items.map((line) => (
            <CartLine key={line.productId} line={line} />
          ))}
        </ul>
        <div className={styles.summary}>
          <dl>
            <dt>Subtotal</dt>
            <dd>
              <strong>{formatPrice(cart.subtotalPaise)}</strong>
            </dd>
            {cart.savingsPaise > 0 && (
              <>
                <dt>You save</dt>
                <dd className={styles.ok}>{formatPrice(cart.savingsPaise)}</dd>
              </>
            )}
          </dl>
          {blocked && <p className={styles.warn}>Fix the items marked above to continue.</p>}
          {/* A visitor who is not logged in is sent to log in on the way. */}
          <button type="button" className={styles.primary} disabled={blocked} onClick={() => navigate('/checkout')}>
            Proceed to checkout
          </button>
        </div>
      </div>
    </section>
  );
}
