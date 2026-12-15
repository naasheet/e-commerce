import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { keys } from '../api/keys.js';
import { productQuery } from '../api/queryClient.js';
import LoadState from '../components/LoadState.jsx';
import AddToCart from '../features/cart/AddToCart.jsx';
import Highlight from '../features/live/Highlight.jsx';
import SaleBar from '../features/live/SaleBar.jsx';
import liveStyles from '../features/live/live.module.css';
import { mergeLive } from '../features/live/liveStore.js';
import FlashCountdown from '../features/products/FlashCountdown.jsx';
import Price from '../features/products/Price.jsx';
import ProductGrid from '../features/products/ProductGrid.jsx';
import StockBadge from '../features/products/StockBadge.jsx';
import styles from '../features/products/products.module.css';
import { useLiveStock } from '../hooks/useLiveStock.js';
import { useViewers } from '../hooks/useViewers.js';

function Gallery({ images, title }) {
  const [selected, setSelected] = useState(0);
  if (images.length === 0) return <div className={styles.noImage}>No image</div>;
  return (
    <div>
      <img className={styles.mainImage} src={images[selected]} alt={title} />
      {images.length > 1 && (
        <div className={styles.thumbs}>
          {images.map((url, i) => (
            <button key={url} type="button" aria-pressed={i === selected} aria-label={`Image ${i + 1}`} onClick={() => setSelected(i)}>
              <img src={url} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Product() {
  const { slug } = useParams();
  const queryClient = useQueryClient();
  const result = useQuery(productQuery(slug));
  const productId = result.data?.product.id;
  const live = useLiveStock(productId ? [productId] : []);
  const others = useViewers(productId) - 1;
  if (!result.data) return <LoadState query={result} />;
  const { related } = result.data;
  const product = mergeLive(result.data.product, live[productId]);

  return (
    <>
      <div className={styles.detail}>
        {/* The key resets the selected image when moving to another product. */}
        <Gallery key={product.id} images={product.images} title={product.title} />
        <div>
          <p>
            <Link to={`/products?category=${product.category.slug}`}>{product.category.name}</Link>
          </p>
          <h1>{product.title}</h1>
          <Price product={product} />
          {product.flashSale && (
            <p>
              <span className={styles.flash}>Flash sale</span> <FlashCountdown sale={product.flashSale} />
              <br />
              Limit {product.flashSale.perUserLimit} per customer
            </p>
          )}
          {product.flashSale?.remaining !== undefined && (
            <Highlight as="div" value={product.flashSale.remaining}>
              <SaleBar sale={product.flashSale} />
            </Highlight>
          )}
          <p>
            <Highlight value={product.available}>
              <StockBadge available={product.available} />
            </Highlight>
          </p>
          {others >= 1 && (
            <p className={liveStyles.social} aria-live="polite">
              {others === 1 ? '1 other person' : `${others} others`} viewing this
            </p>
          )}
          {product.boughtLastHour > 0 && <p className={liveStyles.social}>{product.boughtLastHour} bought in the last hour</p>}
          <p>
            Sold by <Link to={`/stores/${product.storeSlug}`}>{product.storeName}</Link>
          </p>
          {/* The socket announces the new stock; this refetches it only if the socket is down. */}
          <AddToCart
            key={product.id}
            product={product}
            onAdded={() => queryClient.invalidateQueries({ queryKey: keys.stock(product.id) })}
          />
          <p className={styles.description}>{product.description}</p>
        </div>
      </div>
      {related.length > 0 && (
        <section>
          <h2>Related products</h2>
          <ProductGrid products={related} />
        </section>
      )}
    </>
  );
}
