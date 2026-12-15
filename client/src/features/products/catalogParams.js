import { rupeesToPaise } from '../../utils/money.js';

/** Turns the page URL's query string (prices in rupees) into the API's (prices in paise). */
export function toApiQuery(searchParams, fixed = {}) {
  const query = new URLSearchParams();
  for (const key of ['q', 'category', 'seller', 'sort', 'cursor', 'in_stock']) {
    const value = searchParams.get(key);
    if (value) query.set(key, value);
  }
  for (const key of ['min_price', 'max_price']) {
    const paise = rupeesToPaise(searchParams.get(key) ?? '');
    if (paise !== null) query.set(key, paise);
  }
  for (const [key, value] of Object.entries(fixed)) query.set(key, value);
  return query.toString();
}

/** Depth-first list of the category tree, for select boxes. */
export const flattenCategories = (categories = [], depth = 0) =>
  categories.flatMap((category) => [
    { ...category, depth },
    ...flattenCategories(category.children, depth + 1),
  ]);
