import { QueryClient } from '@tanstack/react-query';
import { apiFetch } from './client.js';
import { keys } from './keys.js';

const MINUTE = 60_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // 4xx answers do not change on retry; network and server errors get two more tries.
      retry: (failures, error) => failures < 2 && !(error.status >= 400 && error.status < 500),
    },
  },
});

// Freshness per data kind (docs/PERF.md client rule 2). Keys not listed keep the 30 s default.
const perUser = { staleTime: 0, refetchOnWindowFocus: true };
queryClient.setQueryDefaults(keys.categories, { staleTime: 10 * MINUTE });
queryClient.setQueryDefaults(['products', 'detail'], { staleTime: MINUTE });
queryClient.setQueryDefaults(['cart'], perUser);
queryClient.setQueryDefaults(keys.orders.all, perUser);
queryClient.setQueryDefaults(keys.seller.all, perUser);
queryClient.setQueryDefaults(keys.auth, { staleTime: Infinity, retry: false });
// Kept current by the socket; dropped as soon as no card shows it, so an old value never reappears.
queryClient.setQueryDefaults(['stock'], { staleTime: Infinity, gcTime: 0 });

/** A GET whose request is cancelled when React Query no longer needs it. */
export const get = (path) => ({ signal }) => apiFetch(path, { signal });

// Shared by more than one screen, or by a screen and a prefetch.
export const categoriesQuery = { queryKey: keys.categories, queryFn: get('/categories') };
export const productListQuery = (apiQuery) => ({
  queryKey: keys.products.list(apiQuery),
  queryFn: get(apiQuery ? `/products?${apiQuery}` : '/products'),
});
export const productQuery = (slug) => ({ queryKey: keys.products.detail(slug), queryFn: get(`/products/${slug}`) });
export const orderQuery = (id) => ({ queryKey: keys.orders.detail(id), queryFn: get(`/orders/${id}`) });
