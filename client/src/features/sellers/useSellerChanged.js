import { useQueryClient } from '@tanstack/react-query';
import { keys } from '../../api/keys.js';

/** After a seller write: refetch the dashboard (counts, table, orders) and the shop's catalog. */
export function useSellerChanged() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: keys.seller.all });
    queryClient.invalidateQueries({ queryKey: keys.products.all });
  };
}
