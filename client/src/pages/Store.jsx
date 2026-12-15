import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { keys } from '../api/keys.js';
import { get, productListQuery } from '../api/queryClient.js';
import LoadState from '../components/LoadState.jsx';
import Pagination from '../components/Pagination.jsx';
import ProductGrid from '../features/products/ProductGrid.jsx';
import { toApiQuery } from '../features/products/catalogParams.js';

export default function Store() {
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const store = useQuery({ queryKey: keys.stores.detail(slug), queryFn: get(`/stores/${slug}`) });
  const products = useQuery({ ...productListQuery(toApiQuery(searchParams, { seller: slug })), placeholderData: keepPreviousData });

  if (!store.data) return <LoadState query={store} />;
  const { storeName, productCount, createdAt } = store.data.store;

  return (
    <section>
      <h1>{storeName}</h1>
      <p>
        {productCount} products · Selling since{' '}
        {new Date(createdAt).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
      </p>
      <LoadState query={products} />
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
