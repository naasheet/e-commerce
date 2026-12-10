const customer = ['seller:apply', 'cart:manage:own', 'group_cart:manage:own', 'order:create', 'order:read:own'];

const seller = [
  'store:manage:own',
  'product:create',
  'product:update:own',
  'flash_sale:request',
  'seller_order:read:own',
];

const support = ['user:read:any', 'order:read:any', 'order:note:create', 'refund:request'];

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
