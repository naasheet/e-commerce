import { useState } from 'react';
import { useSellerChanged } from './useSellerChanged.js';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api/client.js';
import { formatPrice } from '../../utils/money.js';
import StockEditor from './StockEditor.jsx';
import styles from './dashboard.module.css';

/** Two clicks to archive, without a blocking browser dialog. */
function ArchiveButton({ product, disabled, onDone, onError }) {
  const [confirming, setConfirming] = useState(false);

  async function archive() {
    if (!confirming) return setConfirming(true);
    try {
      await apiFetch(`/seller/products/${product.id}/archive`, { method: 'POST' });
      onDone();
    } catch (error) {
      onError(error.message);
    }
    setConfirming(false);
  }

  return (
    <button type="button" disabled={disabled} onClick={archive} onBlur={() => setConfirming(false)}>
      {confirming ? 'Confirm archive' : 'Archive'}
    </button>
  );
}

export default function ProductTable({ products, readOnly }) {
  const onChanged = useSellerChanged();
  const [error, setError] = useState('');

  return (
    <div className={styles.tableWrap}>
      {error && <p role="alert">{error}</p>}
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Product</th>
            <th>Price</th>
            <th>Status</th>
            <th title="On hand / reserved">Stock</th>
            <th>Adjust stock</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.id}>
              <td>{p.title}</td>
              <td>{formatPrice(p.pricePaise)}</td>
              <td>{p.status}</td>
              <td className={p.available <= 5 ? styles.lowStock : undefined}>
                {p.stockOnHand}
                {p.stockReserved > 0 && ` (${p.stockReserved} reserved)`}
              </td>
              <td>
                <StockEditor product={p} disabled={readOnly} onSaved={onChanged} />
              </td>
              <td className={styles.actions}>
                <Link to={`/seller/products/${p.id}/edit`}>Edit</Link>
                {p.status !== 'archived' && (
                  <ArchiveButton product={p} disabled={readOnly} onDone={onChanged} onError={setError} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
