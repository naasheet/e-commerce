import { useApi } from '../../hooks/useApi.js';
import ProductCard from './ProductCard.jsx';
import styles from './products.module.css';

export default function FlashStrip() {
  const { data } = useApi('/flash-sales/live');
  const items = data?.items ?? [];
  if (items.length === 0) return null;

  return (
    <section>
      <h2>Live flash sales</h2>
      <div className={styles.strip}>
        {items.map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </div>
    </section>
  );
}
