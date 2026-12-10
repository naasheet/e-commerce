// The API deals in integer paise; people type and read rupees.
// Whole amounts show no decimals; anything with paise shows two.
const format = (digits) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: digits, maximumFractionDigits: digits });
const whole = format(0);
const withPaise = format(2);

export const formatPrice = (paise) => (paise % 100 ? withPaise : whole).format(paise / 100);

export const percentOff = (price, mrp) => (mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0);

/** "1299.5" -> 129950 without floating point arithmetic; null if it is not an amount. */
export function rupeesToPaise(text) {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null;
}

export const paiseToRupees = (paise) => (paise / 100).toFixed(paise % 100 ? 2 : 0);
