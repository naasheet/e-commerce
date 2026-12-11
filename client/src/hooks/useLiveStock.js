import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { getStock, getVersion, subscribe, watch } from '../features/live/liveStore.js';

/** Watches these products and returns { [productId]: latest stock update } as it arrives. */
export function useLiveStock(productIds) {
  const key = productIds.join(',');
  useEffect(() => (key ? watch(key.split(',')) : undefined), [key]);
  const version = useSyncExternalStore(subscribe, getVersion);

  return useMemo(
    () => Object.fromEntries((key ? key.split(',') : []).map((id) => [id, getStock(id)])),
    [key, version], // eslint-disable-line react-hooks/exhaustive-deps
  );
}
