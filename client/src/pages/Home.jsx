import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { categoriesQuery, productListQuery } from '../api/queryClient.js';
import LoadState from '../components/LoadState.jsx';
import FlashStrip from '../features/products/FlashStrip.jsx';
import ProductGrid from '../features/products/ProductGrid.jsx';
import styles from '../features/products/products.module.css';

export default function Home() {
  const categories = useQuery(categoriesQuery);
  const newest = useQuery(productListQuery('sort=newest'));
  // Departments (categories with children) are the featured ones.
  const featured = categories.data?.categories.filter((c) => c.children.length > 0) ?? [];

  return (
    <>
      {featured.length > 0 && (
        <section>
          <h2>Shop by category</h2>
          <div className={styles.categories}>
            {featured.map((c) => (
              <Link key={c.id} to={`/products?category=${c.slug}`}>
                {c.name}
              </Link>
            ))}
          </div>
        </section>
      )}
      <FlashStrip />
      <section>
        <h2>Newest arrivals</h2>
        <LoadState query={newest} />
        {newest.data && <ProductGrid products={newest.data.items.slice(0, 12)} />}
        <p>
          <Link to="/products">See all products</Link>
        </p>
      </section>
    </>
  );
}
