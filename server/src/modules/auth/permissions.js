// Everyone who can log in can shop.
const shopping = ['cart:manage:own', 'group_cart:manage:own'];

const customer = ['seller:apply', ...shopping, 'order:create', 'order:read:own'];

const seller = [
  ...shopping,
  'store:manage:own',
  'product:create',
  'product:update:own',
  'flash_sale:request',
  'seller_order:read:own',
];

const support = [...shopping, 'user:read:any', 'order:read:any', 'order:note:create', 'refund:request'];

const adminOnly = [
  'product:update:any',
  'seller:approve',
  'flash_sale:approve',
  'refund:approve',
  'user:role:change',
  'audit:read',
];

export const PERMISSIONS = Object.freeze({
  customer: Object.freeze(customer),
  seller: Object.freeze(seller),
  support: Object.freeze(support),
  admin: Object.freeze([...new Set([...customer, ...seller, ...support, ...adminOnly])]),
});

export const ROLES = Object.freeze(Object.keys(PERMISSIONS));

export const can = (user, permission) => PERMISSIONS[user.role]?.includes(permission) ?? false;
