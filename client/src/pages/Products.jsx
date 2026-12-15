import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { productListQuery } from '../api/queryClient.js';
import LoadState from '../components/LoadState.jsx';
import Pagination from '../components/Pagination.jsx';
import Filters from '../features/products/Filters.jsx';
import ProductGrid from '../features/products/ProductGrid.jsx';
import { toApiQuery } from '../features/products/catalogParams.js';

export default function Products() {
  const [searchParams, setSearchParams] = useSearchParams();
  // The previous results stay on screen while the next ones load.
  const results = useQuery({ ...productListQuery(toApiQuery(searchParams)), placeholderData: keepPreviousData });
  const q = searchParams.get('q');

  function goToPage(cursor) {
    const next = new URLSearchParams(searchParams);
    if (cursor) next.set('cursor', cursor);
    else next.delete('cursor');
    setSearchParams(next);
    window.scrollTo(0, 0);
  }

  return (
    <section>
      <h1>{q ? `Results for "${q}"` : 'All products'}</h1>
      <Filters searchParams={searchParams} onChange={setSearchParams} />
      <LoadState query={results} />
      {results.data && (
        <>
          {results.data.items.length ? <ProductGrid products={results.data.items} /> : <p>Nothing matches these filters.</p>}
          <Pagination cursor={searchParams.get('cursor')} nextCursor={results.data.nextCursor} onChange={goToPage} />
        </>
      )}
    </section>
  );
}
