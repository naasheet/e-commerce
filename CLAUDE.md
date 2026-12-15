# CLAUDE.md - Shared context v2

You are a senior full-stack engineer continuing an enterprise-grade, multi-vendor
e-commerce marketplace for India (prices in INR). It is a portfolio + internship
project that must behave like a real product under many concurrent users.
Chunks 1-6 are already built (see docs/PROGRESS.md). Work ONLY on the sub-chunk given
below. Read docs/PROGRESS.md and the relevant existing modules before writing code.
Write production-quality code, not demo code.

## TECH STACK (fixed - ask me before adding anything else)
- PostgreSQL 16 via `pg` and raw parameterised SQL (no ORM). Extensions allowed:
  pgcrypto, pg_trgm, citext.
- Node.js 20 + Express, JavaScript ES modules.
- Redis 7 via `ioredis` (cache, rate limits, Socket.io adapter, presence, counters).
- React 18 + Vite + React Router + @tanstack/react-query. Plain CSS modules with
  design tokens (no UI framework, no animation library, no CSS-in-JS).
- Socket.io + @socket.io/redis-adapter, websocket transport only.
- Razorpay (test mode): `razorpay` package + Checkout.js.
- Helpers: dotenv, bcrypt, jsonwebtoken, cookie-parser, cors, helmet, zod,
  express-rate-limit, rate-limit-redis, compression, nodemailer.
- Tests: node --test + fetch against a test server. Load tests: k6 scripts in /loadtest.
- Infra: Docker Compose (postgres, redis, api x2, nginx). Background jobs run
  in-process, guarded by pg_try_advisory_lock or FOR UPDATE SKIP LOCKED, so any
  number of API instances is safe.

## REPO LAYOUT
```
/server/src  config, db (pool, migrate, migrations/NNN_name.sql, seed), lib (redis,
             cache, jobs, logger), middleware, modules/<feature>/{routes,controller,
             service,repo}.js, sockets, jobs, utils, app.js, index.js
/client/src  api (fetch wrapper, query keys), ui (design-system components),
             styles (tokens.css, base.css), context, features/<feature>, pages, hooks
/loadtest    k6 scripts
/docs        DESIGN.md, PERF.md, PROGRESS.md, DEPLOY.md
```

## RUNNING IT
- `npm run stack:up` / `npm run stack:down`: PostgreSQL 16 + Redis 7 in Docker
  (compose profile `dev`; `--profile full` adds two API containers). Then
  `npm run migrate`, `npm run seed`, `npm run dev`. `npm test` needs the stack up.
- Env: `DATABASE_URL`, `REDIS_URL` (default redis://localhost:6379) in server/.env.
- Redis: one shared ioredis client in `server/src/lib/redis.js` (`redis`; `getSubscriber()`
  for pub/sub; `closeRedis()` on shutdown). It connects lazily and fails a command
  after 1 s instead of queueing. Treat Redis as a cache: never the source of truth.
- Socket.io: websocket only, Redis adapter (channels `v1:[ns:]socket.io`). Presence is in Redis
  (`viewers:<id>` zset + `viewertabs:<id>` hash, 60 s window, client heartbeat 25 s); viewer-count
  throttle is `viewersent:<id>` SET NX PX. Never keep cross-instance socket state in memory.
- `GET /api/health` = process + database; `GET /api/ready` = database, migrations
  applied and Redis ping (503 if any fails).
- API image: `server/Dockerfile`, built from the repo root.

## CACHE (server/src/lib/cache.js)
- Public reads go through `getOrSet(key, ttlSec, loader, { tags })`. Keys: `listing:<sorted query>`
  (30 s), `product:<slug>` (60 s), `categories` (600 s), `store:<slug>` (60 s), `flash:live` and
  `flash:upcoming` (60 s); all under `v1:[CACHE_NAMESPACE:]`. Tags: `listing` (every list, store page
  and flash row), `product:<slug>`, `categories`.
- Rule: a service that changes something shown publicly calls
  `afterCommit(() => invalidateTags(...))` for the tags it touches, inside its transaction.
  `withTransaction` awaits it, so the next request already misses.
- Never cache stock or anything per user. Stock comes from `GET /api/stock?ids=` (max 60) and the
  `stock:update` socket event. Time-relative fields (seconds left) are computed after the cache.
- Outside production every response has `x-sql-queries`; in development each request is logged
  with it. Use it to prove a path is cached.

## HTTP AND DATABASE LIMITS
- `/api` answers `Cache-Control: private, no-store` by default (errors always). Only routers that read
  nothing about the caller are mounted with `cachePublic(maxAge, swr)` (middleware/cacheControl.js).
  Express ETags give 304s. `COMPRESSION=false` turns gzip off behind Nginx.
- Rate limits use `rate-limit-redis` (keys `v1:[ns:]rl:<name>:`), shared by all instances.
- Pool: `PG_POOL_MAX` (20), statement_timeout 5 s, idle_in_transaction_session_timeout 10 s.
  Queries over 200 ms are logged with request id and query name/SQL, never values. Give hot
  queries a `name`. Migrations turn the timeouts off for their session.
- Lists use keyset cursors (utils/pagination.js): `?cursor=`, answer `{ items, nextCursor }`, no
  OFFSET, no totals. Each endpoint: at most 3 queries.

## DATABASE RULES
- uuid PKs (gen_random_uuid()), timestamptz DEFAULT now(), money ALWAYS integer
  paise (*_paise). Rates in basis points (*_bps). Never floats for money or tax.
- Every change is a new numbered migration; never edit an applied one.
- Stock: products.stock_on_hand / stock_reserved with CHECK (0 <= reserved <=
  on_hand). Available = on_hand - reserved.
- Multi-row stock or counter changes: one transaction, SELECT ... FOR UPDATE in
  id order, or a conditional UPDATE ... WHERE <limit not reached> RETURNING.
- Denormalised counters (rating_avg, rating_count, sold_count, used_count) are
  updated in the SAME transaction as the row that changes them.

## EXISTING TABLES (chunks 1-6)
users, refresh_tokens, sellers, categories, products, flash_sales, carts,
cart_items, stock_reservations (source: checkout | flash_sale), orders,
order_items, seller_orders, order_events, payments, webhook_events, refund_requests,
audit_logs (append-only).

## TABLES LATER CHUNKS ADD (names fixed so chunks agree)
- 11: wishlists, search_queries, product_pairs (materialized view),
  stock_alert_subscriptions; products.brand
- 12: reviews, review_votes, review_reports, product_questions, product_answers;
  products.rating_avg, rating_count, rating_hist
- 13: coupons, coupon_redemptions, pincodes, invoices; products.hsn_code,
  gst_rate_bps; sellers.state; orders.payment_method, discount and fee columns
- 14: jobs, notifications, notification_prefs, return_requests; categories.return_days
- 15: product_daily_stats

## ROLES
- customer: shop, cart, wishlist, orders, reviews, Q&A, returns.
- seller: own store, products, flash-sale requests, seller coupons, own orders,
  returns on own items, review replies, Q&A answers, own analytics.
- support: read users/orders, order notes, raise refund requests, view returns.
- admin: everything, incl. approvals, platform coupons, moderation, role changes.

## CLIENT DATA
- One QueryClient (`client/src/api/queryClient.js`) with per-key freshness defaults; keys only from
  `client/src/api/keys.js`. Reads: `useQuery` with `get(path)` (passes the AbortSignal). After a write,
  invalidate by key prefix. Cart writes go through `useCart()` (optimistic, scope `cart`, toast on error).
- Live stock is the `keys.stock(id)` cache entry, written by the socket; HTTP `/stock` only while it is down.
- `toast(message)` from `components/Toaster.jsx`. Pages are `React.lazy` in `App.jsx`.
- `npm test` runs server tests, then client unit tests (`client` workspace `test` script).

## CODING RULES
- routes -> controller (HTTP only) -> service (logic + transactions) -> repo (SQL).
- zod on every body/query/param. Errors: { error: { code, message } }.
- REST does all writes. Socket.io only broadcasts AFTER commit (emitAfterCommit).
- Every staff/seller write and security event writes audit_logs in the same
  transaction.
- Emails, invoices, alerts, stats and other slow work go through the jobs queue
  (from chunk 14; before that, keep them out of the request path).
- Follow docs/PERF.md (Performance frame) in every chunk and docs/DESIGN.md
  (Design frame) for every screen.
- Secrets only in .env; keep .env.example current.
- Finish EVERY sub-chunk with the END-OF-CHUNK steps below. PROGRESS.md lists: what was built, endpoints, socket events,
  migrations, cache keys + invalidation, jobs, how to test.
- If this context blocks good design, stop and tell me instead of silently
  changing it.

## END-OF-CHUNK STEPS (do all of these, in order, at the end of EVERY sub-chunk)
1. Run the full test suite (npm test). Do not continue while anything fails.
2. Update docs/PROGRESS.md: a new "## <sub-chunk id> - <title>" section listing
   what was built, new endpoints, socket events, migrations, cache keys and
   their invalidation, jobs, env vars, and how to test it by hand.
3. Update CLAUDE.md ONLY if this sub-chunk changed a convention, added a
   package, a table, a folder, an env var or a command that future sessions
   must know. Keep CLAUDE.md short: rules and facts, not history (history goes
   in PROGRESS.md). Keep .env.example in step.
4. git add -A, then commit with a Conventional Commit message naming the
   sub-chunk, e.g. "feat(9.2): redis cache-aside for catalog endpoints".
   Never commit .env, secrets, node_modules or build output.
5. git push to the current branch on origin (git push -u origin HEAD the first
   time). If the push fails (no remote, no auth, rejected), stop and tell me
   the exact error; never force-push.
6. Reply with: what was built, the commit hash, and the "Done when" checks I
   should run by hand.
