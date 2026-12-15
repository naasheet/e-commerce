import styles from './products.module.css';

export default function StockBadge({ available }) {
  if (available === undefined) return null; // not loaded yet
  if (available <= 0) return <span className={`${styles.badge} ${styles.out}`}>Out of stock</span>;
  if (available <= 5) return <span className={`${styles.badge} ${styles.low}`}>Only {available} left</span>;
  return <span className={`${styles.badge} ${styles.in}`}>In stock</span>;
}
