import { useQuery } from '@tanstack/react-query';
import { categoriesQuery } from '../../api/queryClient.js';
import { flattenCategories } from './catalogParams.js';
import styles from './products.module.css';

const FIELDS = ['category', 'min_price', 'max_price', 'in_stock', 'sort'];

/** The URL is the only state: the form is rebuilt from it and writes back to it. */
export default function Filters({ searchParams, onChange }) {
  const { data } = useQuery(categoriesQuery);
  const categories = flattenCategories(data?.categories);

  function apply(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams(searchParams);
    for (const field of FIELDS) {
      const value = form.get(field)?.toString().trim();
      if (value) next.set(field, value);
      else next.delete(field);
    }
    next.delete('cursor');
    onChange(next);
  }

  const submitNow = (event) => event.currentTarget.form.requestSubmit();
  const value = (name) => searchParams.get(name) ?? '';

  return (
    <form key={`${searchParams}|${categories.length}`} className={styles.filters} onSubmit={apply}>
      <label>
        Category
        <select name="category" defaultValue={value('category')} onChange={submitNow}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.slug}>
              {'\u00a0\u00a0'.repeat(c.depth) + c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Min price (₹)
        <input type="number" name="min_price" min="0" step="1" defaultValue={value('min_price')} />
      </label>
      <label>
        Max price (₹)
        <input type="number" name="max_price" min="0" step="1" defaultValue={value('max_price')} />
      </label>
      <label>
        Sort by
        <select name="sort" defaultValue={value('sort')} onChange={submitNow}>
          <option value="">{searchParams.get('q') ? 'Relevance' : 'Newest'}</option>
          {searchParams.get('q') && <option value="newest">Newest</option>}
          <option value="price_asc">Price: low to high</option>
          <option value="price_desc">Price: high to low</option>
        </select>
      </label>
      <label className={styles.check}>
        <input type="checkbox" name="in_stock" value="true" defaultChecked={value('in_stock') === 'true'} onChange={submitNow} />
        In stock only
      </label>
      <button type="submit">Apply</button>
    </form>
  );
}
