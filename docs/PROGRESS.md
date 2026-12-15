# Progress

## Chunk 1: project setup, database and seed data

### Built

- npm workspaces (`server`, `client`) with root scripts `dev`, `build`, `migrate`, `seed`, `test`.
- Express 5 API: request id, helmet, CORS with credentials, cookie parser, 100 kB JSON limit, central error handler, graceful shutdown.
- Environment validation with zod; the process exits listing every missing or invalid variable.
- `pg` pool with `withTransaction(fn)`. `int8` columns are returned as numbers (error if unsafe).
- Migration runner: one transaction per file, advisory lock against concurrent runs, checksum check that rejects edits to applied files.
- Seed: 10 users, 3 approved sellers, categories under 5 parent departments, 150 products from dummyjson, 2 flash sales.
- React 18 + Vite shell: header (search, cart, login), footer, placeholder pages, `apiFetch` wrapper, proxy for `/api` and `/socket.io`.

### Endpoints

| Method | Path | Response |
|---|---|---|
| GET | `/api/health` | 200 `{ "status": "ok", "db": "up" }`, or 503 `{ "status": "degraded", "db": "down" }` |

Errors use `{ error: { code, message } }`.

### Socket events

None yet.

### Migrations

- `001_core_schema.sql`: all core tables, enums, constraints, indexes, `products.updated_at` trigger, append-only trigger on `audit_logs`.
- `002_flash_sale_status.sql`: `flash_sales.status` (`pending`, `approved`, `rejected`; default `pending`). Seeded sales are `approved`. Only approved sales should ever go live.

### Schema decisions

- Money columns are `bigint` paise.
- `users.email` must be stored in lower case.
- `audit_logs` rejects UPDATE, DELETE and TRUNCATE. `actor_id` has no foreign key.
- `seller_orders.status` and `order_events.status` use the `order_status` enum.
- Seeding clears business tables but keeps `audit_logs`, and refuses to run when `NODE_ENV=production`.

### Setup and test

1. Install PostgreSQL 16 and create an empty database named `marketplace`.
2. If `server/.env` does not exist, copy `server/.env.example` to it. Set `DATABASE_URL` and both JWT secrets.
3. Use Node 20.19 or later (`fnm use` reads `.nvmrc`), then `npm install`
4. `npm run migrate` (running it again prints "Nothing to migrate.")
5. `npm run seed` (needs internet; prints the test accounts)
6. `npm test` (set `TEST_DATABASE_URL` to use a separate database; test rows are rolled back)
7. `npm run dev`, then open http://localhost:5173. Health: http://localhost:5173/api/health

Manual constraint checks in `psql`, after seeding (all three must fail):

```sql
UPDATE audit_logs SET action = 'x';
DELETE FROM audit_logs;
UPDATE products SET stock_reserved = stock_on_hand + 1;
```

### Verified on

Node 20.20.2. Chunks 1 to 4 were re-verified together on PostgreSQL 16.16.

### Open items

- `apiFetch` does not refresh tokens yet; that belongs with authentication.

## Chunk 2: authentication, access control and audit log

### Built

- Register (customers only), login, logout, refresh, current user. bcrypt cost 12.
- Access token: 15 minute JWT cookie. Refresh token: 64 random bytes, 7 days, stored as SHA-256, rotated on every use.
- Replaying a used or logged-out refresh token ends all of that user's sessions and is audited.
- Every authenticated request checks the database, so logout, deactivation and role changes apply immediately.
- Role to permission map (`modules/auth/permissions.js`), `requireAuth`, `requireRole`, `requirePermission`, `assertOwnsSeller`.
- `logAudit(client, …)` writes in the caller's transaction and strips sensitive fields.
- Login and register are limited to 10 requests per 15 minutes per IP (counted per server instance).
- Client: `AuthContext`, login and register pages, silent refresh with one retry (one refresh at a time across tabs), `ProtectedRoute`, user menu.

### Endpoints

| Method | Path | Access | Success |
|---|---|---|---|
| POST | `/api/auth/register` | public, rate limited | 201 `{ user }` and cookies |
| POST | `/api/auth/login` | public, rate limited | 200 `{ user }` and cookies |
| POST | `/api/auth/refresh` | refresh cookie | 200 `{ user }` and new cookies |
| POST | `/api/auth/logout` | refresh cookie (optional) | 204 |
| GET | `/api/auth/me` | logged in | 200 `{ user }` |
| PATCH | `/api/admin/users/:id/role` | `user:role:change` (admin) | 200 `{ user }` |

Error codes: `VALIDATION_ERROR` 400, `INVALID_CREDENTIALS` / `UNAUTHENTICATED` / `SESSION_EXPIRED` 401,
`ACCOUNT_DISABLED` / `FORBIDDEN` / `CANNOT_CHANGE_OWN_ROLE` 403, `USER_NOT_FOUND` 404, `EMAIL_TAKEN` 409, `RATE_LIMITED` 429.

### Socket events

None yet.

### Migrations

- `003_refresh_token_sessions.sql`: `refresh_tokens.family_id` (one login) and `revoked_reason`.

### Audit actions

`auth.register`, `auth.login`, `auth.login_failed`, `auth.logout`, `auth.token_reuse`, `user.role_change`.

### Configuration

- `TRUST_PROXY` (default 0): number of reverse proxies in front of the API. Set it in deployment, or every client shares one rate limit and the audit IP is the proxy's.

### How to test

- `npm test` uses a separate database (the configured name plus `_test`, created if missing, or `TEST_DATABASE_URL`).
- In the browser: register, reload, log out. Log in as `admin@marketplace.test` to see the Admin Panel link.

### Not covered yet

- Changing a user's role to `seller` does not create a store; that belongs with seller onboarding.
- Expired rows in `refresh_tokens` are not cleaned up.
- Verified on Node 20.20.2 and PostgreSQL 16.16.

## Chunk 3: multi-vendor catalog and seller dashboard

### Built

- Seller application, and admin approve / reject / suspend. Approval changes the user's role to `seller`.
- Seller product management for their own products: create, edit, archive, stock adjustment under a row lock.
- Public catalog: full-text search, filters, sorting, pages of 24, product detail with related products, category tree, store page, live flash sales.
- Client: home, listing with filters kept in the URL, product, store, Become a Seller, Seller Dashboard and product form.

### Endpoints

| Method | Path | Access |
|---|---|---|
| POST | `/api/sellers/apply` | customer |
| GET | `/api/sellers/me` | logged in |
| GET | `/api/admin/sellers?status=&page=` | admin |
| POST | `/api/admin/sellers/:id/approve`, `/reject`, `/suspend` | admin |
| GET | `/api/seller/summary` | seller |
| GET, POST | `/api/seller/products` | seller |
| GET, PATCH | `/api/seller/products/:id` | seller, own product |
| POST | `/api/seller/products/:id/archive`, `/:id/stock` | seller, own product |
| GET | `/api/products`, `/api/products/:slug` | public |
| GET | `/api/categories`, `/api/stores/:slug`, `/api/flash-sales/live` | public |

`/api/products` takes `q`, `category`, `seller` (slugs), `min_price`, `max_price` (paise), `in_stock`,
`sort` (`relevance`, `price_asc`, `price_desc`, `newest`) and `page`. The browser URL uses rupees for the two prices.

### Socket events

None yet.

### Migrations

- `004_catalog.sql`: `sellers.phone`, generated `products.search_vector` with a GIN index.

### Audit actions

`seller.apply`, `seller.approve`, `seller.reject`, `seller.suspend`, `user.role_change`,
`product.create`, `product.update`, `product.archive`, `product.stock_adjust`.

### Behaviour to know

- Rejecting an application deletes the row so the person can apply again; the audit log keeps it.
- A suspended seller keeps the role and can view the dashboard but cannot change products.
- A product's slug is fixed at creation, so links keep working after a title change.
- Price filters and price sorting use the live flash sale price when there is one.
- Search also looks for `smartphone` and `iphone` when the query says phone or mobile (`modules/products/searchTerms.js`).
- Seeded flash sales last two or three hours; run `npm run seed` again to get a live one.

### How to test

- `npm test` covers onboarding, ownership (403), stock locking, search, filters, suspension and audit rows.
- In the browser: register, open **Become a Seller**, then approve as admin. There is no admin screen yet, so run this in the browser console while logged in as the admin:

```js
const { items } = await (await fetch('/api/admin/sellers?status=pending')).json();
await fetch(`/api/admin/sellers/${items[0].id}/approve`, { method: 'POST' });
```

### Not covered yet

- Image upload (URLs only), admin screens, cart and checkout.
- Verified on Node 20.20.2 and PostgreSQL 16.16.

## Chunk 4: cart, stock reservation and flash sales

### Built

- Cart API with server-side pricing, savings and per-line warnings; guest cart in local storage, merged at login.
- Reservation service (`modules/inventory/service.js`): `reserve`, `release`, `convert`, `extend`. It is the only code that changes reserved stock.
- Checkout start / extend once / cancel.
- Expiry worker every 30 seconds, one instance at a time, batches of 200.
- Flash sales: seller request, admin approve or reject (audited), per-user limit, live and upcoming lists.
- Client: cart page, checkout page with countdown, flash countdown on cards and product page, cart badge.

### Endpoints

| Method | Path | Access |
|---|---|---|
| GET | `/api/cart` | logged in |
| POST | `/api/cart/items` | logged in |
| PATCH, DELETE | `/api/cart/items/:productId` | logged in |
| POST | `/api/cart/merge` | logged in |
| POST | `/api/cart/preview` | public (guest pricing) |
| POST | `/api/checkout/start`, `/extend`, `/cancel` | logged in |
| GET, POST | `/api/seller/flash-sales` | seller |
| GET | `/api/admin/flash-sales?status=` | admin |
| POST | `/api/admin/flash-sales/:id/approve`, `/reject` | admin |
| GET | `/api/flash-sales/live`, `/upcoming` | public |

A shortage returns 409 `INSUFFICIENT_STOCK` with `error.details.items` (`productId`, `requested`, `available`, `reason`).

### Socket events

None yet.

### Migrations

- `005_reservations.sql`: `flash_sales.reserved_qty` and `created_at`, with `CHECK (sold_qty + reserved_qty <= sale_qty)`; `stock_reservations.extended`.

### Audit actions

`flash_sale.request`, `flash_sale.approve`, `flash_sale.reject`.

### Configuration

- `RESERVATION_TTL_SECONDS` (default 600).

### Behaviour to know

- A flash sale's free units are `sale_qty - sold_qty - reserved_qty`.
- While a sale runs, the product is sold only through it: the per-user limit also caps the cart quantity.
- Changing the quantity of a held flash item keeps its original deadline. Calling checkout start again does not restart the clock.
- Cancelling checkout releases checkout holds. Flash holds belong to the cart and run out on their own timer.
- Lock order everywhere: reservations, then products by id, then flash sales by id.
- Sellers and support staff can shop too (`cart:manage:own`).

### How to test

- `npm test` includes 50-way races for normal stock, flash sales, the per-user limit and checkout.
- In the browser: add the live flash item to the cart to see its timer, then check out. Set `RESERVATION_TTL_SECONDS=30` to watch a hold expire.

### Not covered yet

- Payment (`convert` is ready for it), and screens for sellers to request or admins to approve flash sales (API only).
- Verified on Node 20.20.2 and PostgreSQL 16.16.

## Chunk 5: Razorpay payments, orders and seller commissions

### Built

- Orders from checkout holds, split per seller with commission rounded down; idempotent on `Idempotency-Key`.
- Razorpay order creation, signature verification, webhook, 5-minute reconciliation job. All end in `finalizePayment` (`modules/payments/finalize.js`), safe to run repeatedly.
- Refunds: support requests, admin approves or rejects.
- Seller fulfilment (processing, shipped with tracking, delivered) and earnings.
- Client: address and payment on the checkout page, success page, My Orders, order detail with per-seller packages, seller Orders tab.

### Endpoints

| Method | Path | Access |
|---|---|---|
| POST | `/api/orders` | logged in, header `Idempotency-Key`, body `{ shippingAddress }` |
| GET | `/api/orders`, `/api/orders/:id` | own orders; support and admin can read any one |
| POST | `/api/payments/verify` | the payer |
| POST | `/api/payments/webhook` | Razorpay signature |
| POST | `/api/refunds/requests` | support, admin; `{ orderId, amount_paise, reason }` |
| GET | `/api/admin/refunds?status=` | admin |
| POST | `/api/admin/refunds/:id/approve`, `/reject` | admin |
| GET | `/api/seller/orders`, `/api/seller/earnings` | seller |
| PATCH | `/api/seller/orders/:id` | seller, own package; `{ status, trackingNumber }` |

### Socket events

None yet.

### Migrations

- `006_payments.sql`: `orders.idempotency_key`, `seller_orders.tracking_number`, `payments.refunded_paise`, new table `refund_requests`.

### Audit actions

`order.paid`, `order.paid_without_stock`, `payment.signature_invalid`, `payment.webhook_signature_invalid`,
`seller_order.status_change`, `refund.request`, `refund.approve`, `refund.reject`, `refund.processed`, `refund.failed`.

### Behaviour to know

- Placing an order keeps its items for 20 minutes. Unpaid orders are settled by reconciliation after 15.
- A user has one unpaid order at a time; a different one replaces it.
- A failed payment cancels the order. If a later attempt succeeds it is honoured.
- Money that arrives after the stock has gone cancels the order and raises a refund request. Nothing is refunded without an admin.
- Only a full refund returns stock, and only for packages not yet shipped. Partial refunds do not change commission or payout.

### Razorpay setup

1. Put test mode keys in `server/.env`: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`.
2. For webhooks, add `https://<public-host>/api/payments/webhook` in the Razorpay dashboard with events `payment.captured`, `payment.failed`, `refund.processed`, and set the same secret as `RAZORPAY_WEBHOOK_SECRET`. Razorpay cannot reach `localhost` without a tunnel; reconciliation covers that case.

### How to test

- `npm test` replaces Razorpay with a stand-in and covers the signature, webhook, reconciliation, commission, fulfilment and refund cases.
- With test keys: pay with a [Razorpay test card or UPI id](https://razorpay.com/docs/payments/payments/test-card-details/).

### Not covered yet

- **Never run against real Razorpay** (no test keys yet): a card or UPI payment, and a refund appearing in the dashboard.
- Support and admin screens (API only).

## Chunk 6: live stock and viewer counts

### Built

- Socket.io on the API's HTTP server. Users are identified by the access cookie; guests get an `anon_id` cookie.
- Per-connection rate limit, zod validation of every payload, Origin check.
- Rooms: `product:<id>`, `user:<id>`, `staff`.
- `sockets/emitter.js`: `emitAfterCommit(event, room, payload)` fires only after the surrounding transaction commits.
- Live stock on the product page and visible cards, flash sale bar, viewer count, "bought in the last hour".
- Logout and role changes disconnect the user's sockets so they reconnect with the right identity.

### Endpoints

No new routes. `GET /api/products/:slug` now includes `boughtLastHour`; flash sale objects include `saleQty`.

### Socket events

| Direction | Event | Payload |
|---|---|---|
| client → server | `product:watch`, `product:unwatch` | `{ productIds }` (at most 60 watched per connection) |
| client → server | `product:view`, `product:unview` | `{ productId }` |
| server → client | `stock:update` | `{ productId, available, flashSale: { remaining } or null }` |
| server → client | `viewers:update` | `{ productId, count }` |
| server → client | `session` | `{ userId }` or `{ userId: null }` for a guest |

Stock updates for one product are batched over 250 ms. Viewer counts are sent at most once every 2 seconds per product.

### Migrations

None.

### Limits to know

- **Presence and broadcasts are per server instance.** Running several instances needs a shared Socket.io adapter, which is a new dependency (ask before adding). Until then, a change made on one instance is not announced to browsers connected to another.
- A viewer is a logged-in user or an anonymous cookie. Someone who clears cookies, or opens a private window, counts again.
- The page shows the other viewers (the total minus yourself), from one other person upwards.
- The cart and checkout pages do not update live.

### How to test

- `npm test` covers the handshake, validation, rate limit, batching, rollback, expiry, viewer counting and throttling.
- In the browser: open one product in a normal and a private window, then buy in one.

### Dependency note

The root `package.json` overrides `ws` under `engine.io-client` to a release without the memory exhaustion advisory. `npm audit` is clean; `npm ls` labels the override "invalid". Remove it once `engine.io-client` allows the newer version.

## Chunk 7: group carts with split payment (removed in 8.2-8.3)

History only: the feature, its tables, endpoints and events no longer exist.

### Built

- Create a group, invite by link, join, remove or leave, member limit, new link.
- Shared items, each recording who added it. Members change their own; the owner changes any.
- Lock, unlock, checkout: one stock hold and one order for the group, one Razorpay order per payer. "Owner pays" is the same flow with a single payer.
- Deadline job: collects shares paid with the browser closed, otherwise cancels, releases stock and refunds.
- Client: Shop together, group list and group page, "Add to group cart" on product pages, presence dots, toasts, WhatsApp share.

### Endpoints

| Method | Path | Access |
|---|---|---|
| GET, POST | `/api/group-carts` | logged in; POST `{ name, split_mode, max_members? }` |
| POST | `/api/group-carts/join/:token` | logged in |
| GET | `/api/group-carts/:id` | member |
| PATCH | `/api/group-carts/:id` | owner |
| POST | `/api/group-carts/:id/invite`, `/lock`, `/unlock`, `/checkout` | owner |
| DELETE | `/api/group-carts/:id/members/:userId` | owner, or yourself to leave |
| POST, PATCH, DELETE | `/api/group-carts/:id/items`, `/items/:itemId` | member (own items), owner (any) |
| POST | `/api/group-carts/:id/pay` | a member with a share |

Payment confirmation uses the existing `/api/payments/verify` and webhook.

### Socket events (room `group:<id>`)

- Client → server: `group:watch`, `group:unwatch` (`{ groupId }`, membership checked).
- Server → client: `group:member_joined`, `member_left`, `item_added`, `item_updated`, `item_removed`, `locked`, `unlocked`, `checkout_started`, `payment_update`, `completed`, `cancelled`, plus `updated` (settings or invite link) and `presence` (`{ groupId, online }`).
- Every change carries the group's `version`. The client refetches when it sees a newer one, and on every reconnect.

### Migrations

- `007_group_carts.sql`: `group_carts.name`, `max_members`, `version`.

### Audit actions

`group_cart.cancel` (and `order.paid` when the last share arrives).

### Configuration

- `GROUP_PAYMENT_SECONDS` (default 1200). Overdue groups are closed within about 10 seconds of the deadline.

### Behaviour to know

- Group carts use the regular price. Flash sale prices do not apply.
- Unlocking is possible only before checkout.
- A declined payment does not end the group; the member can retry until the deadline.
- A share paid after the group was cancelled is refunded automatically.
- Support refund requests on a group order come out of one member's payment at a time.
- There is no shipping charge; the share calculation already splits one exactly if added.

### Not covered yet

- As in chunk 5, never run against real Razorpay.


## 8.1 - Frames into the repo and baseline report

### Built

- `CLAUDE.md` (repo root): shared context v2 plus the END-OF-CHUNK steps. Replaces `docs/CONTEXT.md`, which is deleted.
- `docs/DESIGN.md` (design frame) and `docs/PERF.md` (performance frame).
- `docs/BASELINE.md`: test results on a fresh database (78/78 pass), TODOs (none), the full removal list for the group cart / split payment feature (8.2-8.3), and gaps between the repo and CLAUDE.md.
- No code, endpoints, socket events, migrations, cache keys, jobs or env vars changed.

### How to test by hand

1. Create an empty database, point `DATABASE_URL` at it, run `npm run migrate` and `npm run seed`: 001-007 apply, seed prints the test accounts.
2. `npm test` with `TEST_DATABASE_URL` set to another empty database: 78 pass, 0 fail.
3. Check `CLAUDE.md`, `docs/DESIGN.md`, `docs/PERF.md`, `docs/BASELINE.md` exist and `docs/CONTEXT.md` does not.

## 8.2 - Remove group cart and split payment (server + database)

### Built

- Migration `008_remove_group_cart.sql`, safe on a database with data, in one transaction:
  - gives back stock (and flash sale stock) held by active `group_cart` reservations and marks them `released`;
  - cancels group orders still `pending_payment` (order, seller orders, unpaid payments, order event, audit log) and queues each captured share as a `requested` refund for an admin;
  - moves group refunds the old worker had left `processing` to `failed`, so an admin can resend them (sending looks for an existing Razorpay refund first);
  - maps remaining `group_cart` reservations to `checkout`, recreates `reservation_source` as `('checkout', 'flash_sale')`, drops `orders.group_cart_id`, `stock_reservations.group_cart_id`, the three group tables and their enums.
- Deleted: `modules/group-carts/`, `jobs/groupDeadline.js` (deadline + automatic refund worker), the `group:<id>` room, `group:watch` / `group:unwatch` and every `group:*` emit, `group_cart:manage:own`, `GROUP_PAYMENT_SECONDS`.
- `orders/repo.js`, `payments/service.js` back to their chunk 6 form. Inventory `reserve` no longer takes `groupCartId`. Payment reconciliation no longer skips group orders.
- Old group orders keep several payment rows, so the paths that read payments still handle that:
  - `finalizePayment` settles the exact payment named by `razorpayOrderId` (verify and webhook pass it). A payment smaller than the order total never sells the order: stock is released, the order is cancelled and a refund is requested.
  - Refund approval sends the refund against the request's own payment (it used the order's latest payment).

### Endpoints, events, env, jobs

- Removed: all of `/api/group-carts/*` (now 404), socket events `group:*`, env var `GROUP_PAYMENT_SECONDS`, the group deadline job.
- No new endpoints, events, cache keys or jobs.

### How to test by hand

1. Fresh database: `npm run migrate` applies 001-008; `npm run seed` works.
2. Copy of an existing database (`pg_dump` 16 into a new database), then `npm run migrate`: 008 applies. Check `\dT reservation_source` lists only `checkout, flash_sale`, and no `group_*` tables remain.
3. `npm test`: 71 pass, including `no overselling under load`, the chunk 5 payment and refund suites and `no longer serves group carts`.
4. `grep -riE "group_cart|groupCart|group-cart" server/src --exclude-dir=migrations` prints nothing. (Migrations 001, 007 and 008 still name the old tables; applied migrations are never edited.)
5. The client still shows the group pages until 8.3; their API calls now return 404.

## 8.3 - Remove group cart (client) and green baseline

### Built

- Client: deleted the group pages (`Groups`, `GroupCart`, `JoinGroup`), routes `/groups`, `/groups/:id`, `/g/:token`, `features/groups/` (add to group, members, items, payment, share link, `useGroup`, toasts), the Toaster, the "Group carts" menu link, the "Shop together" links on the cart, "Add to group cart" on the product page, and the `group:cancelled` listener in `SocketContext`. `SocketContext` stays: it owns the connection that live stock uses.
- `docs/BASELINE.md` deleted (it listed no failing tests and no TODOs, so nothing else needed fixing). `CLAUDE.md` no longer mentions group carts.
- No endpoints, events, migrations, cache keys, jobs or env vars changed.

### v2 baseline

The starting point for chunk 9 on:

- Features: chunks 1-6 (auth and sessions, sellers and catalog, cart and stock holds, flash sales, Razorpay payments, orders and refunds, live stock and viewer counts). Group carts and split payment are gone; migration 008 removed their schema.
- Migrations 001-008 apply on a fresh database and on one with data.
- `npm test`: 71 tests, all passing, twice in a row on the same test database.
- Client builds with no warnings: about 277 KB JS (90 KB gz), 9 KB CSS (2.5 KB gz).
- Not yet in the repo (from `CLAUDE.md`): Redis and its packages, TanStack Query, `compression`, `nodemailer`, design tokens and `client/src/ui`, `/loadtest`, Docker Compose, `docs/DEPLOY.md`. Socket presence and rate limits are still in process memory. The design frame is not applied yet.

### How to test by hand

1. `npm run migrate` on your dev database (applies 008), then `npm run dev`.
2. Register, add to cart, check out, pay with a Razorpay test card, open the order page: it shows Paid.
3. Open a product with a live flash sale in two tabs: the sale bar, viewer count and stock update in both after a purchase.
4. `/groups` and `/g/anything` show the Not found page; the account menu has no "Group carts".

## 9.1 - Docker Compose and Redis

### Built

- `docker-compose.yml`:
  - Profile `dev`: `postgres:16-alpine` (postgres/postgres, database `marketplace`) and `redis:7-alpine` (appendonly off, maxmemory 256mb, allkeys-lru). Named volumes `pgdata` and `redisdata`, healthchecks, host ports `POSTGRES_PORT` (default 5432) and `REDIS_PORT` (6379).
  - Profile `full`: adds `api-1` and `api-2` from one image on ports 4001 and 4002, healthchecked on `/api/ready`. nginx comes in 9.6.
- `server/Dockerfile`: two stages on `node:20-alpine`, `npm ci --omit=dev` for the server workspace only, runs as `node`. Built from the repo root because the lockfile is the workspace's. `.dockerignore` keeps out `.env`, `node_modules`, the client, docs and tests. The image is 228 MB.
- `server/src/lib/redis.js`: one shared ioredis client, `getSubscriber()` for a pub/sub connection when one is needed, and `closeRedis()`, called on SIGINT/SIGTERM. Connects lazily, and a command fails after 1 s instead of waiting.
- `REDIS_URL` in the zod config (default `redis://localhost:6379`). `.env.example` now matches the compose credentials.
- `GET /api/ready`: database ping, no pending migrations (`pendingMigrations()` in `db/migrate.js`), Redis ping. 200 when all pass, otherwise 503 with `{ status, db, migrations, redis, pending? }`. `GET /api/health` is unchanged.
- Root scripts `stack:up` (`docker compose --profile dev up -d --wait`) and `stack:down`. New `README.md` with the quick start.
- New package: `ioredis` (server).

### Endpoints, events, cache keys, jobs

- New: `GET /api/ready`. No socket events, cache keys or jobs yet.
- Env: `REDIS_URL`; for compose only, `POSTGRES_PORT` and `REDIS_PORT`.

### How to test by hand

1. Clean clone: `npm install`, copy `server/.env.example` to `server/.env` and fill in the JWT secrets, then `npm run stack:up`, `npm run migrate`, `npm run seed`, `npm run dev`. http://localhost:5173 loads and `curl localhost:4000/api/ready` returns 200.
2. `docker compose stop redis`: `/api/ready` returns 503 with `"redis":"down"` within about 1 s, and `/api/health` stays 200. `docker compose --profile dev start redis`: ready goes back to 200 without restarting the API.
3. `docker compose --profile full up -d --build --wait`: `curl localhost:4001/api/ready` and `:4002` both return 200 (migrate the database first).

## 9.2 - Redis cache-aside for catalog reads

### Built

- `server/src/lib/cache.js`:
  - `getOrSet(key, ttlSec, loader, { tags })`: JSON values under `v1:` (plus `CACHE_NAMESPACE:` if set). A soft expiry is stored inside the value and the key lives for twice the TTL. Past the soft expiry the stale copy is served while one request refreshes it.
  - Single flight: on a miss one request takes `SET NX PX` on `<key>:lock` and loads. Others wait up to 200 ms for its copy, then load themselves.
  - Tags are random stamps folded into the key. `invalidateTags(...tags)` writes new stamps. A tag that is missing (LRU, expiry) gets a fresh stamp, so old keys never come back.
  - If Redis is not connected, or a command fails, the loader answers. A down Redis is skipped at once, with no per-request wait.
  - `stats()` and `clearCache()`. Seed clears the cache after reseeding.
- Stock is out of every cached response: no `available`, no `flashSale.remaining`, no seconds left in the cards. New `GET /api/stock?ids=a,b,c` (1-60 uuids, zod, `Cache-Control: no-store`) returns `{ stock: [{ productId, available, flashSale: { remaining } | null }] }` from one query (primary keys + `flash_sales_product_idx`). The socket uses the same query (`modules/stock/repo.js`).
- Cached: `GET /api/products` (30 s), `/api/products/:slug` (60 s, with related cards and "bought in the last hour"), `/api/categories` (600 s), `/api/stores/:slug` (60 s), `/api/flash-sales/live` and `/upcoming` (60 s). After the cache, the service drops sales that have ended and works out `secondsRemaining` / `secondsUntilStart` from now.
- `withTransaction` now awaits after-commit tasks, so a write's invalidation is done before it answers.
- Per-request SQL counter: the `x-sql-queries` header outside production, and a request log line in development (`[id] GET /api/products/x 200 2.1ms sql=0`).
- Client: `liveStore` fetches `/api/stock` (batched, 60 per call) for products it starts watching, and after "Add to cart". The stock badge, sale bar and add-to-cart button wait for live stock instead of trusting cached numbers.

### Endpoints, cache keys, invalidation

- New: `GET /api/stock?ids=`, `GET /api/admin/cache-stats` (admin, permission `cache:read`): `{ stats: { <prefix>: { hit, miss, stale } } }` from the Redis hash `v1:stats`.
- Keys and tags:

  | Key | TTL | Tags |
  |---|---|---|
  | `listing:<sorted filters & page>` | 30 s | `listing` |
  | `product:<slug>` | 60 s | `product:<slug>` |
  | `categories` | 600 s | `categories` |
  | `store:<slug>` | 60 s | `listing` |
  | `flash:live`, `flash:upcoming` | 60 s | `listing` |

- Invalidated after commit:
  - Seller product create: `listing`.
  - Update and archive: `listing` and `product:<slug>`.
  - Stock adjust: `listing` (listings filter and sort by stock).
  - Flash sale approve: `listing` and `product:<slug>`.
  - Seller approve and suspend: `listing` and every `product:<slug>` of that seller.
- Not invalidated, so it waits for the TTL:
  - A sale starting (it shows up within 60 s; an ended sale disappears at once).
  - The related cards on other product pages.
  - "Bought in the last hour".
- Not built, because the endpoints don't exist: admin product archive and flash-sale "end".
- New env var: `CACHE_NAMESPACE` (optional). Tests use Redis database 15 and a namespace per process.

### How to test by hand

1. `npm run seed`, then `npm run dev`. Open a product page twice. The API log shows `sql=3` and then `sql=0` for `GET /api/products/<slug>`.
2. As its seller, change the price (Seller centre, or `PATCH /api/seller/products/:id`). Reload the product page: the new price shows at once.
3. `docker compose stop redis`: product pages and listings still load, in a few ms. Start it again and caching resumes.
4. As admin, `GET /api/admin/cache-stats` shows hits and misses per prefix.
5. `npm test`: 81 pass.

## 9.3 - HTTP caching, shared rate limits, DB tuning

### Built

- `middleware/cacheControl.js`:
  - `noStore` is the default for all of `/api`. Error responses always get `private, no-store`, so an error on a public route is never cached.
  - `cachePublic(30, 60)` (`public, max-age=30, stale-while-revalidate=60`) is on the routers that read nothing about the caller: products (listing and detail), categories, stores, flash sales.
  - Express's weak ETag answers `If-None-Match` with 304.
- `compression` for responses over 1 KB. `COMPRESSION=false` turns it off behind Nginx.
- Login and register limits (10 per 15 min per IP, as before) now count in Redis via `rate-limit-redis`, under `v1:[ns:]rl:login:` and `rl:register:`. Every API instance shares the counts, and a restart keeps them. If Redis is down the limit is skipped (`passOnStoreError`) rather than blocking logins.
- `pg` pool:
  - `max` from `PG_POOL_MAX` (default 20), `statement_timeout` 5 s, `idle_in_transaction_session_timeout` 10 s, `application_name=marketplace-api`.
  - `migrate` sets both timeouts to 0 for its own session.
- Slow-query log: every query (pooled or in a transaction) is timed in the same patch as the SQL counter. Over 200 ms it logs `[<request id>] slow query 312ms: <query name or SQL, one line, 160 chars>`, never parameter values.
- Keyset pagination (`utils/pagination.js`):
  - Every list takes `?cursor=` and answers `{ items, nextCursor }`, with no `page`, `total` or `totalPages`.
  - The cursor is the last row's sort values (base64url JSON). The query is `WHERE (sort cols) < (cursor) ORDER BY ... LIMIT n+1`.
  - A cursor from another sort order, or a malformed one, gives 400 `INVALID_CURSOR`.
  - Client: Pagination is "First page" plus "Next", with Back being the browser's back. The "N products" count is gone from the listing.

### Queries fixed (`x-sql-queries`, cold cache)

| Endpoint | Before | After | Change |
|---|---|---|---|
| `GET /api/products` (listing/search) | 2 | 1 | count(*) + OFFSET page → one keyset query |
| `GET /api/orders/:id` | 5 | 1 | order, items, packages, events, payments → one query with json_agg subqueries |
| `GET /api/orders` | 2 | 1 | count + OFFSET → keyset |
| `GET /api/seller/orders` | 2 | 1 | count + OFFSET → keyset (items already aggregated) |
| `GET /api/seller/products` | 2 | 1 | count + OFFSET → keyset |
| `GET /api/admin/sellers` | 2 | 1 | count + OFFSET → keyset |
| `GET /api/products/:slug` | 3 | 3 | no N+1: product, related, bought-last-hour (0 when cached) |
| `GET /api/cart` | 3 | 3 | no N+1: items, products (one `= ANY`), holds |

No loop ran a query per row in any of these; the extra queries were counts and per-section reads.

### Endpoints and env

- Changed: the list endpoints above take `cursor` instead of `page`.
- New env vars: `PG_POOL_MAX`, `COMPRESSION`.
- New packages: `compression`, `rate-limit-redis` (both on the CLAUDE.md helper list).
- No migrations, socket events or jobs.

### How to test by hand

1. Product headers and revalidation:
   - `curl -I localhost:4000/api/products/<slug>` shows `Cache-Control: public, max-age=30, stale-while-revalidate=60` and an `ETag`.
   - The same request with `-H 'If-None-Match: <etag>'` returns `304 Not Modified`.
   - `curl -I localhost:4000/api/cart` shows `Cache-Control: private, no-store`.
2. Rate limit across a restart: POST a wrong login 11 times and the 11th is 429. Restart the API and the next attempt is still 429. `redis-cli --scan --pattern 'v1:rl:*'` shows the counter.
3. Timeouts: in psql as the app, `SELECT pg_sleep(6)` through the API pool is cancelled after 5 s. Anything over 200 ms appears as a `slow query` line.
4. Paging: on `/products`, Next moves through pages with no repeats, and the browser's Back returns to the previous page.
5. `npm test`: 83 pass.

## 9.4 - Socket.io across multiple instances

### Built

- `@socket.io/redis-adapter`: `io.to(room).emit` reaches sockets on every API instance. The pub client is the shared `redis` (its `publish` failures are caught, since the adapter leaves them unhandled and they would crash the process during a Redis outage); the sub client is `getSubscriber()`. Channels are `v1:[ns:]socket.io#...`, so test runs and namespaces on one Redis stay apart.
- WebSocket transport only, on server and client (`transports: ['websocket']`): no long-polling, so no sticky sessions. The `anon_id` cookie is now set on the WebSocket upgrade response.
- Presence moved from process memory to Redis (`sockets/presence.js`):
  - `viewers:<productId>` sorted set, viewerKey (`u:<userId>` or `a:<anonId>`) -> last seen ms. Count = `ZCOUNT` over the last 60 s.
  - `viewertabs:<productId>` hash, viewerKey -> open tabs. Leaving (unview or disconnect) decrements it in one Lua script and removes the person only at 0, so a second tab, on any instance, keeps them counted.
  - Both keys expire 120 s after the last view/heartbeat.
  - Client heartbeat: `product:heartbeat` every 25 s while a product page is open (`liveStore.js`).
  - Job (every 30 s, on each instance; idempotent, so no lock): scans `viewers:*`, drops members older than 60 s and their tab counts, and re-announces those products. This covers tabs on an instance that crashed.
- `viewers:update` throttle shared across instances: whoever takes `viewersent:<productId>` (`SET NX PX 2000`) sends the count; the others retry after its `PTTL`, so the last change is never lost and the room gets at most one message per 2 s.
- Stock batching (250 ms) no longer skips products without a watcher on the local instance (watchers may be elsewhere): one `readStock` query per batch, fanned out by the adapter.
- Kept: 60-id watch cap, per-socket token bucket (20 burst, 5/s).

### Endpoints, events, env

- New socket event (client -> server): `product:heartbeat` `{}`. Re-sending `product:view` for the page already viewed is also a heartbeat.
- On a server error a socket event now acks `{ ok: false, error: 'unavailable' }`.
- New package: `@socket.io/redis-adapter`. No migrations, HTTP endpoints or env vars.

### Redis keys (all under `v1:[CACHE_NAMESPACE:]`)

| Key | Type | TTL | Written by |
|---|---|---|---|
| `viewers:<productId>` | zset | 120 s from last activity | view, heartbeat; trimmed by the job |
| `viewertabs:<productId>` | hash | 120 s | view, leave; trimmed by the job |
| `viewersent:<productId>` | string | 2 s | viewer-count throttle |
| `socket.io#...` | pub/sub channels | - | adapter |

### How to test by hand

1. `npm test`: 85 pass. `tests/sockets.test.js` "two instances" starts a second API process (`src/index.js`) on a free port, connects one client to each, buys on each side (in-process reserve and HTTP checkout on the child) and sees the other side's `stock:update`, shows three viewers across both, then kills the child: its client reconnects to the first instance and keeps getting updates, and is counted as the same person.
2. `docker compose --profile full up -d --build`, then open a product page through `localhost:4001` and the same product in another browser through `localhost:4002`. Both show 2 viewers. Add the product to a cart and check out in one: the other's stock changes within a second.
3. `redis-cli -n 0 ZRANGE v1:viewers:<productId> 0 -1 WITHSCORES` shows the viewers; the scores move every 25 s while the page is open.
4. `docker compose stop api-2`: tabs on 4002 lose their connection (until Nginx fronts both in 9.6, reload them on 4001). Within 90 s the count drops by the viewers who did not come back.
5. DevTools Network -> WS: one `socket.io/?EIO=4&transport=websocket` request, no `transport=polling`.

## 9.5 - TanStack Query on the client

### Built

- `@tanstack/react-query` v5. `client/src/api/queryClient.js` holds the one `QueryClient`:
  - Defaults (PERF client rule 2): 30 s stale and no refetch on focus for catalog data; categories 10 min; product detail 60 s; `cart`, `orders`, `seller` 0 s with refetch on focus; `auth` never stale; `stock` never stale with `gcTime: 0`.
  - Retries only network and 5xx errors (twice), never 4xx.
  - Query option helpers used by several screens: `categoriesQuery`, `productListQuery(apiQuery)`, `productQuery(slug)`, `orderQuery(id)`, and `get(path)`, a queryFn that passes React Query's `AbortSignal` to `apiFetch`.
- `client/src/api/keys.js`: the query-key factory (`auth`, `categories`, `products.list/detail`, `flashSales.live`, `stores.detail`, `stock(id)`, `cart(userId)`, `orders.list/detail`, `seller.*`).
- Every `useApi`/`useEffect` read is now `useQuery`, and `hooks/useApi.js` is gone. `LoadState` takes `query={result}`.
  - Auth is a query too (`keys.auth`); `useAuth()` keeps its API.
  - Login, logout and session expiry drop the cart, orders and seller queries, so the next person never sees them.
- Cart (`context/CartContext.jsx`):
  - The context holds only UI state (items that could not be merged at login). `useCart()` reads the cart from the query cache, with the same API as before.
  - Writes are `useMutation` with `scope: { id: 'cart' }`, so they run one at a time.
  - Each write updates the cache at once (`features/cart/optimistic.js`, the same totals rule as the server). An answer is applied only when no newer write is pending. A refused write rolls back, shows a toast with the server's reason and refetches the cart.
  - Guest carts work the same way (local storage + `/cart/preview`).
- `components/Toaster.jsx`: `toast(message)` from anywhere; at most 3 at a time, 5 s each, `role="alert"`.
- Live stock: `stock:update` from the socket writes `keys.stock(id)` with `setQueryData`; `useLiveStock` reads it with `useQueries`.
  - HTTP `/stock?ids=` (batched over 50 ms, 60 ids a request) runs only while the socket is down. When the socket is up, the watch reply carries the current values, so the listing makes no stock request.
  - An entry is dropped when no card shows it. If a product is still watched but its entry was dropped (card → product page), the watch is sent again and the server re-sends the value.
- Search box: results follow typing 250 ms after it pauses (2+ characters away from `/products`). While on `/products` each search replaces the history entry. Enter searches at once. A superseded list request is aborted through the query's `AbortSignal`.
- Prefetch: hovering a product card for 100 ms, or touching it, prefetches `products.detail(slug)`.
- Route-level code splitting: every page is `React.lazy` (Suspense in `Layout`). Seller pages and their `features/sellers` code, and Admin, are separate chunks.
- Seller dashboard writes call `useSellerChanged()`, which invalidates `['seller']` and `['products']`. Placing an order invalidates `['orders']`.
- `npm test` also runs the client's unit test (`node --test` on `optimistic.test.js`).

Not changed:
- Checkout still calls `POST /checkout/start` from an effect. It is a write that places a hold, not a read, so it must not be cached or retried like a query.
- `SocketContext` still calls `/auth/me` once when the socket reports a guest session for a signed-in tab, to refresh the cookie.

### Endpoints, events, env

- No new endpoints, socket events, migrations or env vars. New package: `@tanstack/react-query` (client).

### Measured (production build, `vite preview` + API)

| Scenario | API calls |
|---|---|
| Listing, fresh load, signed in | 4: `auth/me`, `categories`, `products`, `cart` |
| Listing, fresh load, guest | 4: `auth/me`, `auth/refresh` (401), `categories`, `products` (+ `cart/preview` if the guest cart has items) |
| Hover a card, then open it | 1 prefetch, then 0 on the product page |
| Back to the listing | 0 |
| Add to cart, server held 1.5 s | badge 0 → 1 within 200 ms |
| Add to cart, forced 500 | badge 1 → 2 → 1, toast with the server's message |

Development mode shows some calls twice: React StrictMode mounts twice, and a query whose request was aborted on the first unmount runs again.

### How to test by hand

1. `npm run build && npm run preview -w client -- --port 5173` with the API running (or `npm run dev` and expect the StrictMode doubles). DevTools → Network, filter `/api/`.
2. Open `/products`: at most 4 calls. Open a product, press Back: no new `products` or `categories` call within 30 s.
3. Hover a product card: one `GET /api/products/<slug>` after 100 ms. Clicking it then makes no request for the product.
4. Type in the search box on `/products`: one request 250 ms after you stop. Keep typing while one is in flight: the older one shows as cancelled.
5. Add to cart: the badge changes at once. DevTools → Network → right-click `cart/items` → Block request URL, add again: the badge goes back and a toast explains.
6. Load `/products` as a shopper: no `Seller-*.js` chunk is fetched.
7. `npm test`: 85 server + 3 client pass.
