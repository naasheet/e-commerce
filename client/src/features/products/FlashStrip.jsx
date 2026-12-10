import { useEffect, useState } from 'react';
import { useApi } from '../../hooks/useApi.js';
import ProductCard from './ProductCard.jsx';
import styles from './products.module.css';

function timeLeft(endsAt, now) {
  const minutes = Math.max(0, Math.ceil((new Date(endsAt) - now) / 60_000));
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m left` : `${minutes}m left`;
}

export default function FlashStrip() {
  const { data } = useApi('/flash-sales/live');
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const items = data?.items.filter((p) => new Date(p.flashSale.endsAt) > now) ?? [];
  if (items.length === 0) return null;

  return (
    <section>
      <h2>Live flash sales</h2>
      <div className={styles.strip}>
        {items.map((product) => (
          <div key={product.id}>
            <p className={styles.countdown}>{timeLeft(product.flashSale.endsAt, now)}</p>
            <ProductCard product={product} />
          </div>
        ))}
      </div>
    </section>
  );
}
