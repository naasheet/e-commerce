import { formatPrice, percentOff } from '../../utils/money.js';
import styles from './products.module.css';

export default function Price({ product }) {
  const price = product.flashSale?.salePricePaise ?? product.pricePaise;
  const off = percentOff(price, product.mrpPaise);
  return (
    <p className={styles.price}>
      <strong>{formatPrice(price)}</strong>
      {off > 0 && (
        <>
          <s aria-label="Maximum retail price">{formatPrice(product.mrpPaise)}</s>
          <span className={styles.off}>{off}% off</span>
        </>
      )}
    </p>
  );
}
