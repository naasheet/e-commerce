import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import LoadState from '../components/LoadState.jsx';
import AddToCart from '../features/cart/AddToCart.jsx';
import FlashCountdown from '../features/products/FlashCountdown.jsx';
import Price from '../features/products/Price.jsx';
import ProductGrid from '../features/products/ProductGrid.jsx';
import StockBadge from '../features/products/StockBadge.jsx';
import styles from '../features/products/products.module.css';
import { useApi } from '../hooks/useApi.js';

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
  const result = useApi(`/products/${slug}`);
  if (!result.data) return <LoadState {...result} />;
  const { product, related } = result.data;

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
              {product.flashSale.remaining} left at this price, limit {product.flashSale.perUserLimit} per customer
            </p>
          )}
          <p>
            <StockBadge available={product.available} />
          </p>
          <p>
            Sold by <Link to={`/stores/${product.storeSlug}`}>{product.storeName}</Link>
          </p>
          {/* Adding to the cart changes what is available, so the page reloads its data. */}
          <AddToCart key={product.id} product={product} onAdded={result.reload} />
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
