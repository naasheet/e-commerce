import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useCart } from '../../context/CartContext.jsx';
import { MAX_QTY } from './guestCart.js';
import { describeError } from './messages.js';
import styles from './cart.module.css';

export default function AddToCart({ product, onAdded }) {
  const { user } = useAuth();
  const { add } = useCart();
  const [qty, setQty] = useState(1);
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(false);
  const loading = product.available === undefined; // live stock not loaded yet
  const max = loading ? 0 : Math.min(MAX_QTY, product.available, product.flashSale?.perUserLimit ?? MAX_QTY);

  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setResult(null);
    try {
      await add(product.id, qty);
      const held = user && product.flashSale;
      setResult({ ok: true, text: held ? 'Added and reserved for you.' : 'Added to cart.' });
      onAdded?.();
    } catch (error) {
      setResult({ ok: false, text: describeError(error) });
    } finally {
      setPending(false);
    }
  }

  return (
    <form className={styles.addForm} onSubmit={submit}>
      {max > 0 && (
        <label>
          Qty{' '}
          <select value={Math.min(qty, max)} onChange={(e) => setQty(Number(e.target.value))}>
            {Array.from({ length: max }, (_, i) => (
              <option key={i + 1}>{i + 1}</option>
            ))}
          </select>
        </label>
      )}
      <button type="submit" className={styles.primary} disabled={pending || loading || max <= 0}>
        {!loading && max <= 0 ? 'Out of stock' : 'Add to cart'}
      </button>
      {result && (
        <p role={result.ok ? 'status' : 'alert'} className={result.ok ? styles.ok : styles.warn}>
          {result.text} {result.ok && <Link to="/cart">View cart</Link>}
        </p>
      )}
    </form>
  );
}
