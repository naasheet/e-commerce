import { Link, useSearchParams } from 'react-router-dom';
import LoadState from '../components/LoadState.jsx';
import Pagination from '../components/Pagination.jsx';
import ProductTable from '../features/sellers/ProductTable.jsx';
import styles from '../features/sellers/dashboard.module.css';
import { useApi } from '../hooks/useApi.js';
import { formatPrice } from '../utils/money.js';

export default function Seller() {
  const [searchParams, setSearchParams] = useSearchParams();
  const summary = useApi('/seller/summary');
  const products = useApi(`/seller/products?${searchParams}`);

  if (!summary.data) return <LoadState {...summary} />;
  const { store, productCount, lowStockCount, unitsSold, revenue30dPaise } = summary.data;
  const suspended = store.status !== 'approved';

  const refresh = () => {
    summary.reload();
    products.reload();
  };
  const filterBy = (status) => setSearchParams(status ? { status } : {});

  const cards = [
    ['Products', productCount],
    ['Low stock (5 or fewer)', lowStockCount],
    ['Units sold', unitsSold],
    ['Revenue, last 30 days', formatPrice(revenue30dPaise)],
  ];

  return (
    <section>
      <h1>{store.storeName}</h1>
      {suspended ? (
        <p role="alert">Your store is suspended. Its products are hidden and cannot be changed.</p>
      ) : (
        <p>
          <Link to={`/stores/${store.slug}`}>View your storefront</Link>
        </p>
      )}

      <div className={styles.cards}>
        {cards.map(([label, value]) => (
          <div key={label} className={styles.card}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <div className={styles.toolbar}>
        <label>
          Show{' '}
          <select value={searchParams.get('status') ?? ''} onChange={(e) => filterBy(e.target.value)}>
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        {!suspended && <Link to="/seller/products/new">+ Add product</Link>}
      </div>

      {/* Keep showing the table while it reloads, so inline edits do not flicker. */}
      {!products.data && <LoadState {...products} />}
      {products.data && (
        <>
          {products.data.items.length ? (
            <ProductTable products={products.data.items} readOnly={suspended} onChanged={refresh} />
          ) : (
            <p>No products here yet.</p>
          )}
          <Pagination
            page={products.data.page}
            totalPages={products.data.totalPages}
            onChange={(page) => setSearchParams({ ...Object.fromEntries(searchParams), page })}
          />
        </>
      )}
    </section>
  );
}
