// Wipes business data and loads a demo catalog. audit_logs is append-only and is kept.
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { clearCache } from '../../lib/cache.js';
import { closeRedis } from '../../lib/redis.js';
import { slugify } from '../../utils/slug.js';
import { describeDbError } from '../describeDbError.js';
import { pool, withTransaction } from '../pool.js';

const SOURCE_URL = 'https://dummyjson.com/products?limit=0';
const PRODUCT_COUNT = 150;
const PAISE_PER_USD = 85 * 100;

const PASSWORDS = { admin: 'Admin@12345', support: 'Support@12345', seller: 'Seller@12345', customer: 'Customer@12345' };

const USERS = [
  { email: 'admin@marketplace.test', name: 'Admin', role: 'admin' },
  { email: 'support@marketplace.test', name: 'Support Agent', role: 'support' },
  ...[1, 2, 3].map((n) => ({ email: `seller${n}@marketplace.test`, name: `Seller ${n}`, role: 'seller' })),
  ...[1, 2, 3, 4, 5].map((n) => ({ email: `customer${n}@marketplace.test`, name: `Customer ${n}`, role: 'customer' })),
];

const STORES = ['Bharat Bazaar', 'Urban Cart', 'Desi Deals'];

const DEPARTMENTS = {
  Electronics: ['laptops', 'smartphones', 'tablets', 'mobile-accessories'],
  Fashion: ['mens-shirts', 'mens-shoes', 'mens-watches', 'tops', 'womens-bags', 'womens-dresses', 'womens-jewellery', 'womens-shoes', 'womens-watches', 'sunglasses'],
  'Home and Kitchen': ['furniture', 'home-decoration', 'kitchen-accessories', 'groceries'],
  'Beauty and Personal Care': ['beauty', 'fragrances', 'skin-care'],
  'Sports and Vehicles': ['sports-accessories', 'motorcycle', 'vehicle'],
};

const catalogSchema = z.object({
  products: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string(),
        category: z.string().min(1),
        price: z.number().positive(),
        images: z.array(z.url()).default([]),
        thumbnail: z.url().optional(),
      }),
    )
    .min(1),
});

const titleCase = (slug) => slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Seeded generator (mulberry32) so each run produces the same stock and prices. */
function randomSource(seed) {
  let state = seed;
  return (min, max) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return min + Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * (max - min + 1));
  };
}

async function fetchCatalog() {
  const response = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${SOURCE_URL} returned HTTP ${response.status}`);
  return catalogSchema.parse(await response.json()).products;
}

/** Takes one product per category in turn so no category is left out. */
function pickAcrossCategories(products, count) {
  const byCategory = new Map(); // Map.groupBy needs Node 21
  for (const product of products) {
    if (!byCategory.has(product.category)) byCategory.set(product.category, []);
    byCategory.get(product.category).push(product);
  }
  const queues = [...byCategory.values()];
  const picked = [];
  while (picked.length < count && queues.some((q) => q.length)) {
    for (const queue of queues) {
      if (queue.length && picked.length < count) picked.push(queue.shift());
    }
  }
  return picked;
}

async function insert(client, table, row) {
  // Table and column names come only from this file; values are parameterised.
  const columns = Object.keys(row);
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const { rows } = await client.query(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`,
    Object.values(row),
  );
  return rows[0];
}

async function seedUsers(client) {
  const hashes = {};
  for (const [role, password] of Object.entries(PASSWORDS)) hashes[role] = await bcrypt.hash(password, 12);

  const users = [];
  for (const user of USERS) {
    users.push(await insert(client, 'users', { ...user, password_hash: hashes[user.role] }));
  }
  return users;
}

async function seedSellers(client, users) {
  const sellers = [];
  for (const [index, owner] of users.filter((u) => u.role === 'seller').entries()) {
    sellers.push(
      await insert(client, 'sellers', {
        user_id: owner.id,
        store_name: STORES[index],
        slug: slugify(STORES[index]),
        status: 'approved',
        gstin: `TESTGSTIN00000${index + 1}`,
      }),
    );
  }
  return sellers;
}

async function seedCategories(client, products) {
  const parentOf = new Map();
  for (const [name, children] of Object.entries(DEPARTMENTS)) {
    const parent = await insert(client, 'categories', { name, slug: slugify(name) });
    for (const child of children) parentOf.set(child, parent.id);
  }

  const idBySource = new Map();
  for (const source of new Set(products.map((p) => p.category))) {
    const category = await insert(client, 'categories', {
      name: titleCase(source),
      slug: slugify(source),
      parent_id: parentOf.get(source) ?? null,
    });
    idBySource.set(source, category.id);
  }
  return idBySource;
}

async function seedProducts(client, products, sellers, categoryIds) {
  const random = randomSource(42);
  const slugs = new Set();
  const inserted = [];

  for (const [index, source] of products.entries()) {
    let slug = slugify(source.title);
    for (let n = 2; slugs.has(slug); n += 1) slug = `${slugify(source.title)}-${n}`;
    slugs.add(slug);

    const price = Math.round(source.price * PAISE_PER_USD);
    const mrp = Math.ceil((price * (100 + random(5, 25))) / 10000) * 100; // whole rupees
    const images = source.images.length ? source.images : [source.thumbnail].filter(Boolean);

    inserted.push(
      await insert(client, 'products', {
        seller_id: sellers[index % sellers.length].id,
        category_id: categoryIds.get(source.category),
        title: source.title,
        slug,
        description: source.description,
        price_paise: price,
        mrp_paise: mrp,
        images: JSON.stringify(images),
        stock_on_hand: index % 15 === 7 ? 0 : random(0, 50), // guarantees some out-of-stock items
        status: 'active',
        created_at: new Date(Date.now() - index * 60_000), // gives "newest first" a real order
      }),
    );
  }
  return inserted;
}

async function seedFlashSales(client, products, adminId) {
  const [live, upcoming] = products.filter((p) => p.stock_on_hand >= 10);
  if (!upcoming) throw new Error('Not enough stocked products for two flash sales');

  const now = Date.now();
  const minutes = (n) => new Date(now + n * 60_000);
  const sale = (product, startsAt, endsAt) =>
    insert(client, 'flash_sales', {
      product_id: product.id,
      sale_price_paise: Math.round(product.price_paise * 0.65),
      sale_qty: 10,
      per_user_limit: 2,
      status: 'approved',
      starts_at: startsAt,
      ends_at: endsAt,
      created_by: adminId,
    });

  await sale(live, minutes(-5), minutes(120));
  await sale(upcoming, minutes(60), minutes(180));
  return [live.title, upcoming.title];
}

async function main() {
  if (env.NODE_ENV === 'production') throw new Error('Refusing to seed: this deletes data and NODE_ENV is production.');

  // Fetch first, so a network failure leaves the database untouched.
  const products = pickAcrossCategories(await fetchCatalog(), PRODUCT_COUNT);

  const summary = await withTransaction(async (client) => {
    await client.query(`
      TRUNCATE users, refresh_tokens, sellers, categories, products, flash_sales, carts, cart_items,
        stock_reservations, orders, order_items, seller_orders, order_events, payments,
        webhook_events, refund_requests`);

    const users = await seedUsers(client);
    const sellers = await seedSellers(client, users);
    const categoryIds = await seedCategories(client, products);
    const inserted = await seedProducts(client, products, sellers, categoryIds);
    const sales = await seedFlashSales(client, inserted, users.find((u) => u.role === 'admin').id);

    await client.query(
      `INSERT INTO audit_logs (actor_role, action, entity_type, after) VALUES ($1, $2, $3, $4)`,
      ['system', 'seed.run', 'database', JSON.stringify({ products: inserted.length })],
    );
    return { users: users.length, sellers: sellers.length, products: inserted.length, sales };
  });

  // Cached pages describe the old rows; a stale cache must not outlive a reseed.
  try {
    await clearCache();
  } catch (error) {
    console.warn(`Could not clear the Redis cache (${error.message}); cached pages expire within 10 minutes.`);
  }
  console.log(`Seeded ${summary.users} users, ${summary.sellers} sellers, ${summary.products} products.`);
  console.log(`Flash sale live now: ${summary.sales[0]}\nFlash sale in 1 hour: ${summary.sales[1]}`);
  console.log('\nTest accounts (local development only):');
  console.table(USERS.map(({ email, role }) => ({ email, role, password: PASSWORDS[role] })));
}

try {
  await main();
} catch (error) {
  console.error(`Seed failed: ${describeDbError(error)}`);
  process.exitCode = 1;
} finally {
  await Promise.all([pool.end(), closeRedis()]);
}
