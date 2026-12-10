import { Link } from 'react-router-dom';
import FlashCountdown from './FlashCountdown.jsx';
import Price from './Price.jsx';
import StockBadge from './StockBadge.jsx';
import styles from './products.module.css';

export default function ProductCard({ product }) {
  return (
    <article className={styles.card}>
      <Link to={`/products/${product.slug}`} className={styles.cardLink}>
        {product.image ? <img src={product.image} alt="" loading="lazy" /> : <div className={styles.noImage}>No image</div>}
        <h3>{product.title}</h3>
      </Link>
      <Price product={product} />
      {product.flashSale && (
        <>
          <span className={styles.flash}>Flash sale</span>
          <FlashCountdown sale={product.flashSale} />
        </>
      )}
      <StockBadge available={product.available} />
      <Link to={`/stores/${product.storeSlug}`} className={styles.store}>
        {product.storeName}
      </Link>
    </article>
  );
}
