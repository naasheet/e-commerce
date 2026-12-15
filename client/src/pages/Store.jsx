import { useParams, useSearchParams } from 'react-router-dom';
import LoadState from '../components/LoadState.jsx';
import Pagination from '../components/Pagination.jsx';
import ProductGrid from '../features/products/ProductGrid.jsx';
import { toApiQuery } from '../features/products/catalogParams.js';
import { useApi } from '../hooks/useApi.js';

export default function Store() {
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const store = useApi(`/stores/${slug}`);
  const products = useApi(`/products?${toApiQuery(searchParams, { seller: slug })}`);

  if (!store.data) return <LoadState {...store} />;
  const { storeName, productCount, createdAt } = store.data.store;

  return (
    <section>
      <h1>{storeName}</h1>
      <p>
        {productCount} products · Selling since{' '}
        {new Date(createdAt).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
      </p>
      <LoadState {...products} />
      {products.data && (
        <>
          <ProductGrid products={products.data.items} />
          <Pagination
            cursor={searchParams.get('cursor')}
            nextCursor={products.data.nextCursor}
            onChange={(cursor) => setSearchParams(cursor ? { cursor } : {})}
          />
        </>
      )}
    </section>
  );
}
