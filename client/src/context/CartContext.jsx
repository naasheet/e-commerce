import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../api/client.js';
import { MAX_QTY, readGuestCart, writeGuestCart } from '../features/cart/guestCart.js';
import { useAuth } from './AuthContext.jsx';

const CartContext = createContext(null);

const preview = (items) =>
  items.length
    ? apiFetch('/cart/preview', { method: 'POST', body: { items } })
    : Promise.resolve({ items: [], itemCount: 0, subtotalPaise: 0, savingsPaise: 0 });

/** The cart of the current visitor: the server's when logged in, local storage otherwise. */
export function CartProvider({ children }) {
  const { user, status } = useAuth();
  const userId = user?.id ?? null;
  // owner says whose cart is held, so nothing acts on the previous visitor's.
  const [state, setState] = useState({ owner: undefined, cart: null, error: null, skipped: [] });
  const latest = useRef(0);

  /** Applies the result of the newest request only. */
  const apply = useCallback(async (owner, request) => {
    const ticket = ++latest.current;
    const cart = await request;
    if (ticket === latest.current) {
      setState((s) => ({ owner, cart, error: null, skipped: cart.skipped ?? (s.owner === owner ? s.skipped : []) }));
    }
    return cart;
  }, []);

  const load = useCallback(async () => {
    try {
      if (!userId) return await apply(null, preview(readGuestCart()));
      const guest = readGuestCart();
      if (!guest.length) return await apply(userId, apiFetch('/cart'));
      const merged = await apply(userId, apiFetch('/cart/merge', { method: 'POST', body: { items: guest } }));
      writeGuestCart([]); // only once the server has them
      return merged;
    } catch (error) {
      setState((s) => ({ ...s, owner: userId, error }));
      return null;
    }
  }, [userId, apply]);

  useEffect(() => {
    if (status === 'ready') load();
  }, [status, load]);

  const value = useMemo(() => {
    const server = (path, method, body) => apply(userId, apiFetch(path, { method, body }));
    const guest = (change) => {
      const items = change(readGuestCart());
      writeGuestCart(items);
      return apply(null, preview(items));
    };

    return {
      cart: state.owner === userId ? state.cart : null,
      ready: status === 'ready' && state.owner === userId && state.cart !== null,
      error: state.error,
      skipped: state.skipped,
      reload: load,
      add: (productId, qty = 1) =>
        userId
          ? server('/cart/items', 'POST', { productId, qty })
          : guest((items) => {
              const have = items.find((i) => i.productId === productId)?.qty ?? 0;
              return [...items.filter((i) => i.productId !== productId), { productId, qty: Math.min(MAX_QTY, have + qty) }];
            }),
      setQty: (productId, qty) =>
        userId
          ? server(`/cart/items/${productId}`, 'PATCH', { qty })
          : guest((items) => items.map((i) => (i.productId === productId ? { productId, qty } : i))),
      remove: (productId) =>
        userId
          ? server(`/cart/items/${productId}`, 'DELETE')
          : guest((items) => items.filter((i) => i.productId !== productId)),
    };
  }, [state, status, userId, load, apply]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used inside CartProvider');
  return context;
}
