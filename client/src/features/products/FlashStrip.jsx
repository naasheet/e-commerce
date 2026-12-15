import { useQuery } from '@tanstack/react-query';
import { keys } from '../../api/keys.js';
import { get } from '../../api/queryClient.js';
import ProductCard from './ProductCard.jsx';
import styles from './products.module.css';

export default function FlashStrip() {
  const { data } = useQuery({ queryKey: keys.flashSales.live, queryFn: get('/flash-sales/live') });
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
