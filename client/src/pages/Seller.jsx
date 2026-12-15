import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { keys } from '../api/keys.js';
import { get } from '../api/queryClient.js';
import LoadState from '../components/LoadState.jsx';
import Pagination from '../components/Pagination.jsx';
import orderStyles from '../features/orders/orders.module.css';
import ProductTable from '../features/sellers/ProductTable.jsx';
import SellerOrders from '../features/sellers/SellerOrders.jsx';
import styles from '../features/sellers/dashboard.module.css';
import { formatPrice } from '../utils/money.js';

export default function Seller() {
  const [searchParams, setSearchParams] = useSearchParams();
  const summary = useQuery({ queryKey: keys.seller.summary, queryFn: get('/seller/summary') });
  const earnings = useQuery({ queryKey: keys.seller.earnings, queryFn: get('/seller/earnings') });
  const tab = searchParams.get('tab') === 'orders' ? 'orders' : 'products';
  const products = useQuery({
    queryKey: keys.seller.products(searchParams.toString()),
    queryFn: get(`/seller/products?${searchParams}`),
    enabled: tab === 'products',
  });

  if (!summary.data) return <LoadState query={summary} />;
  const { store, productCount, lowStockCount, unitsSold, revenue30dPaise } = summary.data;
  const suspended = store.status !== 'approved';

  const filterBy = (status) => setSearchParams(status ? { status } : {});

  const cards = [
    ['Products', productCount],
    ['Low stock (5 or fewer)', lowStockCount],
    ['Units sold', unitsSold],
    ['Revenue, last 30 days', formatPrice(revenue30dPaise)],
    ...(earnings.data
      ? [
          ['Gross sales', formatPrice(earnings.data.grossPaise)],
          ['Commission', formatPrice(earnings.data.commissionPaise)],
          ['Your payout', formatPrice(earnings.data.payoutPaise)],
        ]
      : []),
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

      <div className={orderStyles.tabs}>
        {['products', 'orders'].map((name) => (
          <button key={name} type="button" aria-pressed={tab === name} onClick={() => setSearchParams({ tab: name })}>
            {name === 'products' ? 'Products' : 'Orders'}
          </button>
        ))}
      </div>

      {tab === 'orders' ? (
        <SellerOrders
          cursor={searchParams.get('cursor')}
          onPage={(cursor) => setSearchParams(cursor ? { tab, cursor } : { tab })}
        />
      ) : (
        <>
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
        {!products.data && <LoadState query={products} />}
        {products.data && (
          <>
            {products.data.items.length ? (
              <ProductTable products={products.data.items} readOnly={suspended} />
            ) : (
              <p>No products here yet.</p>
            )}
            <Pagination
              cursor={searchParams.get('cursor')}
              nextCursor={products.data.nextCursor}
              onChange={(cursor) => {
                const next = new URLSearchParams(searchParams);
                if (cursor) next.set('cursor', cursor);
                else next.delete('cursor');
                setSearchParams(next);
              }}
            />
          </>
        )}
        </>
      )}
    </section>
  );
}
