// Every query key in the app. Prefixes matter: invalidating ['seller'] refreshes every seller query.
export const keys = {
  auth: ['auth', 'me'],
  categories: ['categories'],
  products: {
    all: ['products'],
    list: (apiQuery) => ['products', 'list', apiQuery],
    detail: (slug) => ['products', 'detail', slug],
  },
  flashSales: { live: ['flash-sales', 'live'] },
  stores: { detail: (slug) => ['stores', slug] },
  // One entry per product, so a socket update touches only that product.
  stock: (productId) => ['stock', productId],
  cart: (userId) => ['cart', userId],
  orders: {
    all: ['orders'],
    list: (cursor) => ['orders', 'list', cursor],
    detail: (id) => ['orders', 'detail', id],
  },
  seller: {
    all: ['seller'],
    application: ['seller', 'application'],
    summary: ['seller', 'summary'],
    earnings: ['seller', 'earnings'],
    products: (query) => ['seller', 'products', query],
    product: (id) => ['seller', 'product', id],
    orders: (cursor) => ['seller', 'orders', cursor],
  },
};
