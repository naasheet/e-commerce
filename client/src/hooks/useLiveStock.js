import { useQueries } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { keys } from '../api/keys.js';
import { isSocketDown, loadStock, subscribe, watch } from '../features/live/liveStore.js';

/** Watches these products and returns { [productId]: latest stock } from the query cache. */
export function useLiveStock(productIds) {
  const key = productIds.join(',');
  useEffect(() => (key ? watch(key.split(',')) : undefined), [key]);
  // The socket fills the cache; HTTP is only the fallback while it is down.
  const socketDown = useSyncExternalStore(subscribe, isSocketDown);

  return useQueries({
    queries: productIds.map((id) => ({ queryKey: keys.stock(id), queryFn: () => loadStock(id), enabled: socketDown })),
    combine: (results) => Object.fromEntries(productIds.map((id, i) => [id, results[i].data ?? undefined])),
  });
}
