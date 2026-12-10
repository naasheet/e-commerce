// Mirrors the server's rules so mistakes show next to the field. The server still validates.
import { rupeesToPaise } from '../../utils/money.js';

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i;
const PHONE = /^(\+91)?[6-9]\d{9}$/;

const withoutEmpty = (errors) => Object.fromEntries(Object.entries(errors).filter(([, message]) => message));

export const validateApplication = ({ storeName, gstin, phone }) =>
  withoutEmpty({
    storeName: storeName.length >= 3 ? undefined : 'Use at least 3 characters',
    gstin: GSTIN.test(gstin) ? undefined : 'Enter the 15-character GSTIN',
    phone: PHONE.test(phone) ? undefined : 'Enter a 10-digit Indian mobile number',
  });

export const imageUrls = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

export function validateProduct({ title, categoryId, price, mrp, images, stock }) {
  const pricePaise = rupeesToPaise(price);
  const mrpPaise = rupeesToPaise(mrp);
  const urls = imageUrls(images);

  let mrpError;
  if (!mrpPaise) mrpError = 'Enter an amount in rupees';
  else if (pricePaise && mrpPaise < pricePaise) mrpError = 'MRP cannot be less than the price';

  let imageError;
  if (urls.length > 8) imageError = 'Use at most 8 images';
  else if (!urls.every((url) => /^https?:\/\/\S+$/.test(url))) imageError = 'Each line must be an http(s) URL';

  return withoutEmpty({
    title: title.length >= 3 ? undefined : 'Use at least 3 characters',
    categoryId: categoryId ? undefined : 'Choose a category',
    price: pricePaise ? undefined : 'Enter an amount in rupees',
    mrp: mrpError,
    images: imageError,
    stock: stock === undefined || /^\d{1,6}$/.test(stock) ? undefined : 'Enter a whole number, 0 or more',
  });
}
