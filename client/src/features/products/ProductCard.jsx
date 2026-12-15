import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { productQuery } from '../../api/queryClient.js';
import { useLiveStock } from '../../hooks/useLiveStock.js';
import { useOnScreen } from '../../hooks/useOnScreen.js';
import Highlight from '../live/Highlight.jsx';
import { mergeLive } from '../live/liveStore.js';
import FlashCountdown from './FlashCountdown.jsx';
import Price from './Price.jsx';
import StockBadge from './StockBadge.jsx';
import styles from './products.module.css';

export default function ProductCard({ product: initial }) {
  // Only cards on screen ask for live updates.
  const [ref, visible] = useOnScreen();
  const live = useLiveStock(visible ? [initial.id] : []);
  const product = mergeLive(initial, live[initial.id]);

  // Fetch the product page before the click: after 100 ms of hover (not a mouse passing by), or on touch.
  const queryClient = useQueryClient();
  const hover = useRef(null);
  const prefetch = () => queryClient.prefetchQuery(productQuery(initial.slug));
  const prefetchProps = {
    onMouseEnter: () => (hover.current = setTimeout(prefetch, 100)),
    onMouseLeave: () => clearTimeout(hover.current),
    onTouchStart: prefetch,
  };

  return (
    <article className={styles.card} ref={ref}>
      <Link to={`/products/${product.slug}`} className={styles.cardLink} {...prefetchProps}>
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
      <Highlight value={product.available}>
        <StockBadge available={product.available} />
      </Highlight>
      <Link to={`/stores/${product.storeSlug}`} className={styles.store}>
        {product.storeName}
      </Link>
    </article>
  );
}
