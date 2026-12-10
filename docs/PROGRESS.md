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

Node 20.20.2 and PostgreSQL 15. PostgreSQL 16 is not installed yet (the installer download returned HTTP 403), so it is untested.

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
- Verified on Node 20.20.2 and PostgreSQL 15, not yet on PostgreSQL 16.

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
- Verified on Node 20.20.2 and PostgreSQL 15, not yet on PostgreSQL 16.
