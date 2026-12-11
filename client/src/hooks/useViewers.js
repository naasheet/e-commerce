import { useEffect, useSyncExternalStore } from 'react';
import { getViewerCount, subscribe, view } from '../features/live/liveStore.js';

/** Counts this visitor as viewing the product and returns how many people are, them included. */
export function useViewers(productId) {
  useEffect(() => (productId ? view(productId) : undefined), [productId]);
  return useSyncExternalStore(subscribe, () => getViewerCount(productId));
}
