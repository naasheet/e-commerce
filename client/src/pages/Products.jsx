import { useSearchParams } from 'react-router-dom';
import LoadState from '../components/LoadState.jsx';
import Pagination from '../components/Pagination.jsx';
import Filters from '../features/products/Filters.jsx';
import ProductGrid from '../features/products/ProductGrid.jsx';
import { toApiQuery } from '../features/products/catalogParams.js';
import { useApi } from '../hooks/useApi.js';

export default function Products() {
  const [searchParams, setSearchParams] = useSearchParams();
  const results = useApi(`/products?${toApiQuery(searchParams)}`);
  const q = searchParams.get('q');

  function goToPage(page) {
    const next = new URLSearchParams(searchParams);
    next.set('page', page);
    setSearchParams(next);
    window.scrollTo(0, 0);
  }

  return (
    <section>
      <h1>{q ? `Results for "${q}"` : 'All products'}</h1>
      <Filters searchParams={searchParams} onChange={setSearchParams} />
      <LoadState {...results} />
      {results.data && (
        <>
          <p>
            {results.data.total} product{results.data.total === 1 ? '' : 's'}
          </p>
          {results.data.items.length ? <ProductGrid products={results.data.items} /> : <p>Nothing matches these filters.</p>}
          <Pagination page={results.data.page} totalPages={results.data.totalPages} onChange={goToPage} />
        </>
      )}
    </section>
  );
}
