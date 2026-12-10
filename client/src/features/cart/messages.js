const REASONS = {
  out_of_stock: (item) => (item.available ? `only ${item.available} available` : 'out of stock'),
  per_user_limit: (item) =>
    item.available ? `you can buy only ${item.available} more at the sale price` : 'you have reached the sale limit',
  sale_sold_out: (item) =>
    item.available ? `only ${item.available} left in the sale` : 'all sale units are held right now',
  sale_not_running: () => 'the sale has ended',
  unavailable: () => 'no longer available',
};

export const describeShortage = (item) =>
  `${item.title ?? 'An item'}: ${(REASONS[item.reason] ?? (() => 'not available'))(item)}`;

/** A sentence for any API error, using the shortage details when there are some. */
export const describeError = (error) => error.details?.items?.map(describeShortage).join('. ') ?? error.message;
