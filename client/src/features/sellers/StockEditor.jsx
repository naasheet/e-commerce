import { useState } from 'react';
import { apiFetch } from '../../api/client.js';
import styles from './dashboard.module.css';

/** Adjusts stock by a difference, so a sale happening meanwhile is not overwritten. */
export default function StockEditor({ product, disabled, onSaved }) {
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);

  async function save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const delta = Number(form.delta.value);
    const reason = form.reason.value.trim() || 'Manual adjustment';
    if (!Number.isInteger(delta) || delta === 0) return setMessage('Enter a number like 10 or -2');

    setPending(true);
    setMessage('');
    try {
      await apiFetch(`/seller/products/${product.id}/stock`, { method: 'POST', body: { delta, reason } });
      form.reset();
      onSaved();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className={styles.stockForm} onSubmit={save} noValidate>
      <input name="delta" type="number" step="1" placeholder="+/−" aria-label={`Change stock of ${product.title} by`} disabled={disabled} />
      <input name="reason" placeholder="Reason" minLength={3} maxLength={200} aria-label="Reason" disabled={disabled} />
      <button type="submit" disabled={disabled || pending}>
        Update
      </button>
      {message && <span role="alert">{message}</span>}
    </form>
  );
}
