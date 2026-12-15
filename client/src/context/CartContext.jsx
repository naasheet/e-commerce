import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useMemo, useState } from 'react';
import { apiFetch } from '../api/client.js';
import { keys } from '../api/keys.js';
import { toast } from '../components/Toaster.jsx';
import { MAX_QTY, readGuestCart, writeGuestCart } from '../features/cart/guestCart.js';
import { describeError } from '../features/cart/messages.js';
import { applyCartChange } from '../features/cart/optimistic.js';
import { useAuth } from './AuthContext.jsx';

// UI state only: which items could not be merged at login. The cart itself lives in the query cache.
const CartContext = createContext(null);

const EMPTY = { items: [], itemCount: 0, subtotalPaise: 0, savingsPaise: 0 };
const preview = (items, signal) =>
  items.length ? apiFetch('/cart/preview', { method: 'POST', body: { items }, signal }) : Promise.resolve(EMPTY);

/** A guest's cart is ids and quantities in local storage, priced by the server. */
function changeGuestCart(change) {
  const items = readGuestCart();
  const others = items.filter((i) => i.productId !== change.productId);
  let next = others;
  if (change.type === 'set') {
    next = items.map((i) => (i.productId === change.productId ? { ...i, qty: change.qty } : i));
  } else if (change.type === 'add') {
    const have = items.find((i) => i.productId === change.productId)?.qty ?? 0;
    next = [...others, { productId: change.productId, qty: Math.min(MAX_QTY, have + change.qty) }];
  }
  writeGuestCart(next);
  return preview(next);
}

function sendChange(userId, change) {
  if (!userId) return changeGuestCart(change);
  const path = `/cart/items${change.type === 'add' ? '' : `/${change.productId}`}`;
  if (change.type === 'add') return apiFetch(path, { method: 'POST', body: { productId: change.productId, qty: change.qty } });
  if (change.type === 'set') return apiFetch(path, { method: 'PATCH', body: { qty: change.qty } });
  return apiFetch(path, { method: 'DELETE' });
}

export function CartProvider({ children }) {
  const [skipped, setSkipped] = useState({ userId: null, items: [] });
  const value = useMemo(() => ({ skipped, setSkipped }), [skipped]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

/** The current visitor's cart: the server's when logged in, local storage otherwise. */
export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used inside CartProvider');
  const { user, status } = useAuth();
  const userId = user?.id ?? null;
  const queryClient = useQueryClient();
  const queryKey = keys.cart(userId);

  const query = useQuery({
    queryKey,
    enabled: status === 'ready',
    async queryFn({ signal }) {
      if (!userId) return preview(readGuestCart(), signal);
      const guest = readGuestCart();
      if (!guest.length) return apiFetch('/cart', { signal });
      // Not cancellable: the guest items are dropped only once the server has them.
      const merged = await apiFetch('/cart/merge', { method: 'POST', body: { items: guest } });
      writeGuestCart([]);
      context.setSkipped({ userId, items: merged.skipped ?? [] });
      return merged;
    },
  });

  // Cart writes run one at a time (scope), each shown at once and undone if the server refuses.
  const isLast = () => queryClient.isMutating({ mutationKey: ['cart'] }) === 1;
  const mutation = useMutation({
    mutationKey: ['cart'],
    scope: { id: 'cart' },
    mutationFn: (change) => sendChange(userId, change),
    async onMutate(change) {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData(queryKey);
      queryClient.setQueryData(queryKey, (cart) => applyCartChange(cart, change, MAX_QTY));
      return { previous };
    },
    onSuccess(cart) {
      // An older answer would undo the newer changes still on screen.
      if (isLast()) queryClient.setQueryData(queryKey, cart);
    },
    onError(error, _change, context) {
      queryClient.setQueryData(queryKey, context?.previous);
      toast(describeError(error));
      if (isLast()) queryClient.invalidateQueries({ queryKey });
    },
  });

  return {
    cart: query.data ?? null,
    ready: status === 'ready' && query.data !== undefined,
    error: query.error,
    skipped: context.skipped.userId === userId ? context.skipped.items : [],
    reload: query.refetch,
    /** Resolves with the new cart; rejects after rolling back (the toast has said why). */
    add: (productId, qty = 1, product) => mutation.mutateAsync({ type: 'add', productId, qty, product }),
    setQty: (productId, qty) => mutation.mutateAsync({ type: 'set', productId, qty }),
    remove: (productId) => mutation.mutateAsync({ type: 'remove', productId }),
  };
}
