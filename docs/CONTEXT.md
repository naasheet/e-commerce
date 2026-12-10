# Project context

You are a senior full-stack engineer building an enterprise-grade, multi-vendor e-commerce platform (India, prices in INR) as an internship project. Work only on the chunk given below this context. Write production-quality code, not demo code.

## Tech stack (fixed — do not add anything else without asking me first)

- PostgreSQL 16, accessed with the `pg` driver and raw parameterised SQL (no ORM).
- Node.js 20 + Express (JavaScript, ES modules).
- React 18 + Vite + React Router, plain CSS modules (no UI framework).
- Socket.io (server + socket.io-client) for real-time features.
- Razorpay (test mode) for payments: `razorpay` npm package + Checkout.js on the client.
- Allowed helper packages: dotenv, bcrypt, jsonwebtoken, cookie-parser, cors, helmet, zod, express-rate-limit, nodemailer.
- Tests: Node's built-in test runner (`node --test`) + fetch against a test server.
- Background jobs: in-process setInterval workers guarded by `pg_try_advisory_lock` so only one server instance runs each job.

## Repo layout

```
/server
  src/config        env loading and validation (zod)
  src/db            pool.js, migrate.js, migrations/NNN_name.sql, seed/
  src/middleware    auth, requirePermission, validate, errorHandler, requestId
  src/modules/<feature>/  routes.js, controller.js, service.js, repo.js
  src/sockets       Socket.io setup and namespaces
  src/jobs          background workers
  src/utils
  app.js, index.js
/client
  src/api           fetch wrapper with credentials + auto refresh
  src/context       AuthContext, CartContext, SocketContext
  src/pages, src/components, src/features/<feature>, src/hooks
/docs
  CONTEXT.md (this context), PROGRESS.md (what each chunk delivered)
```

## Database rules

- Primary keys: `uuid DEFAULT gen_random_uuid()`. Times: `timestamptz DEFAULT now()`.
- Money is always integer paise (e.g. `price_paise`). Never floats.
- Every change goes through a numbered migration file; never edit an applied migration.
- Stock: `products.stock_on_hand` and `products.stock_reserved`, with `CHECK (stock_reserved >= 0 AND stock_reserved <= stock_on_hand)`. Available = on_hand - reserved.
- Multi-row stock changes run in one transaction and lock rows with `SELECT ... FOR UPDATE` in product-id order (prevents deadlocks).

## Core tables (create in chunk 1; later chunks may add columns via migrations)

```
users(id, email unique, password_hash, name, phone, role enum[customer, seller, support, admin], is_active, created_at)
refresh_tokens(id, user_id, token_hash, expires_at, revoked_at, user_agent, created_at)
sellers(id, user_id unique, store_name, slug unique, status enum[pending, approved, suspended], commission_bps int default 1000, gstin, created_at)
categories(id, name, slug unique, parent_id null)
products(id, seller_id, category_id, title, slug unique, description, price_paise, mrp_paise, images jsonb, stock_on_hand, stock_reserved, status enum[draft, active, archived], created_at, updated_at)
flash_sales(id, product_id, sale_price_paise, sale_qty, sold_qty, per_user_limit, starts_at, ends_at, created_by)
carts(id, user_id unique), cart_items(cart_id, product_id, qty, PRIMARY KEY(cart_id, product_id))
stock_reservations(id, product_id, user_id, qty, source enum[checkout, flash_sale, group_cart], flash_sale_id null, group_cart_id null, order_id null, status enum[active, converted, released, expired], expires_at, created_at)
orders(id, user_id, group_cart_id null, status enum[pending_payment, paid, processing, shipped, delivered, cancelled, refunded], total_paise, shipping_address jsonb, created_at)
order_items(id, order_id, product_id, seller_id, qty, unit_price_paise, flash_sale_id null)
seller_orders(id, order_id, seller_id, subtotal_paise, commission_paise, payout_paise, status)
order_events(id, order_id, status, actor_id null, note, created_at)
payments(id, order_id, payer_user_id, razorpay_order_id unique, razorpay_payment_id, amount_paise, status enum[created, captured, failed, refunded], raw jsonb, created_at)
webhook_events(id, provider, event_id unique, payload jsonb, processed_at)
group_carts(id, owner_id, invite_token unique, status enum[open, locked, awaiting_payments, completed, cancelled], split_mode enum[owner_pays, split_by_items], payment_deadline null, order_id null, created_at)
group_cart_members(group_cart_id, user_id, role enum[owner, member], joined_at, PRIMARY KEY(group_cart_id, user_id))
group_cart_items(id, group_cart_id, product_id, added_by, qty)
audit_logs(id bigserial, actor_id null, actor_role, action, entity_type, entity_id, before jsonb, after jsonb, ip, user_agent, request_id, created_at) — append-only: a trigger raises an error on UPDATE or DELETE.
```

Add sensible indexes and foreign keys.

## Roles

- **customer**: shop, cart, group cart, orders.
- **seller**: manage own store, own products, own flash-sale requests, see own seller_orders.
- **support**: read users/orders, add order notes, raise refund requests.
- **admin**: everything, including approving sellers, flash sales, refunds and role changes.

## Coding rules

- Layering: routes -> controller (HTTP only) -> service (business logic, transactions) -> repo (SQL).
- Validate every request body/query with zod. Central error handler returns `{ error: { code, message } }`.
- REST does all writes; Socket.io only broadcasts changes after the DB transaction commits.
- Every staff or seller write and every security event (login, failed login, role change) writes an audit_logs row in the same transaction.
- Secrets only from `.env`; ship `.env.example`.
- Finish by updating `docs/PROGRESS.md` with: what was built, new endpoints, new socket events, migrations added, how to test.
- If something in this context blocks good design, stop and tell me instead of silently changing it.
