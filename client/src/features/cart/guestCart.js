// The cart of a visitor who is not logged in: only product ids and quantities. Prices are
// always asked from the server.
const KEY = 'marketplace.guestCart';
export const MAX_QTY = 20;

export function readGuestCart() {
  try {
    const items = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(items)
      ? items.filter((i) => typeof i?.productId === 'string' && Number.isInteger(i.qty) && i.qty >= 1 && i.qty <= MAX_QTY)
      : [];
  } catch {
    return []; // missing, corrupt or blocked storage
  }
}

export function writeGuestCart(items) {
  try {
    if (items.length) localStorage.setItem(KEY, JSON.stringify(items.slice(0, 50)));
    else localStorage.removeItem(KEY);
  } catch {
    // Private browsing can refuse storage; the cart then lasts only until reload.
  }
}
