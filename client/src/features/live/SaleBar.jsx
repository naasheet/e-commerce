import styles from './live.module.css';

export default function SaleBar({ sale }) {
  const percent = Math.max(0, Math.min(100, (sale.remaining / sale.saleQty) * 100));
  return (
    <div>
      <div className={styles.bar} role="progressbar" aria-label="Flash sale units left" aria-valuemin={0} aria-valuemax={sale.saleQty} aria-valuenow={sale.remaining}>
        <div style={{ width: `${percent}%` }} />
      </div>
      <small>
        {sale.remaining} of {sale.saleQty} left at this price
      </small>
    </div>
  );
}
