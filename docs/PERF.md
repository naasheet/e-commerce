# Performance frame

Follow in every sub-chunk.

## BUDGETS (check in sub-chunks 9.6 and 16.3; write real numbers into this file)
API, 2 instances, k6:
- Cached catalog reads (home, listing, product, categories): p95 < 150 ms.
- Writes (add to cart, reserve, wishlist): p95 < 300 ms. Checkout start < 500 ms.
- Error rate < 0.5% at 500 browsing virtual users. Flash sale: zero oversell.

Database, on the scale seed (50k products, 20k users, 200k orders):
- No hot-path query over 50 ms. Slow-query log at > 200 ms with request id.

Browser (Lighthouse mobile): LCP < 2.5 s, CLS < 0.05, initial JS < 180 KB gz,
CSS < 40 KB gz. API calls per page view: listing <= 4, product page <= 4.

## SERVER RULES
1. Stateless API: no state in memory that another instance would need. Sessions
   are JWT cookies; presence, rate limits and counters live in Redis.
2. Cache-aside in Redis via lib/cache.js getOrSet(key, ttlSec, loader):
   product detail 60 s, listing/search page 30 s (key = normalised query),
   categories 10 min, home rows 60 s, autosuggest 5 min. Keys start with "v1:".
3. Stampede protection: on a miss, one request rebuilds (SET NX PX lock); others
   get the stale copy or wait up to 200 ms. Store a soft expiry inside the value
   and refresh in the background when it passes (stale-while-revalidate).
4. Invalidate on write: services delete exact keys and bump tag versions
   (e.g. tag:product:<id>, tag:listing) AFTER the transaction commits.
5. Never cache per-user data in shared keys. Never treat cached stock as truth:
   product JSON is cached WITHOUT stock; stock comes from GET /api/stock?ids=
   (max 60 ids, one indexed query) and live socket updates. Reservations always
   re-check stock under row locks.
6. HTTP: public GETs send Cache-Control: public, max-age=30,
   stale-while-revalidate=60 plus ETag; user data sends private, no-store.
   Built assets are hashed and cached 1 year (immutable).
7. Pagination: keyset (cursor) on every list; max page size 48. No OFFSET deeper
   than page 1 on large tables.
8. No N+1: a list endpoint uses at most 3 queries (use = ANY($1) and json_agg).
9. Denormalised counters instead of COUNT(*) on hot paths; analytics read from
   summary tables or materialized views, never by scanning orders per request.
10. Pool max 20 per instance; statement_timeout 5 s;
    idle_in_transaction_session_timeout 10 s. Keep transactions short: never
    call Razorpay, send email or hit Redis inside an open DB transaction.
11. Slow work (email, invoices, alerts, stats, cache warming) runs in jobs.
12. Every new hot query gets EXPLAIN (ANALYZE, BUFFERS) on the scale seed and a
    note in this file with its index.
13. Socket.io: websocket transport only (no sticky sessions needed), Redis
    adapter, emits batched per 250 ms per product, max 60 watched ids per socket,
    per-socket event rate limit.
14. High-frequency counters (product views, add-to-cart counts) use Redis
    HINCRBY and are flushed to PostgreSQL in batches every 60 s.

## CLIENT RULES
1. All server reads through TanStack Query; no fetching inside useEffect.
   Query keys come from one factory (client/src/api/keys.js).
2. staleTime: categories 10 min, catalog 30 s, product 60 s, cart/orders 0 with
   invalidation after mutations. refetchOnWindowFocus off for catalog data.
3. Mutations for cart and wishlist are optimistic with rollback on error.
4. Search input: debounce 250 ms and cancel the previous request (AbortSignal).
5. Prefetch the product query on card hover (after 100 ms) or touchstart.
6. Route-level code splitting; seller and admin code never loads for shoppers.
7. Live stock only for products visible on screen (IntersectionObserver); no
   polling anywhere.
8. Images: explicit size or aspect-ratio, lazy below the fold, LCP image
   fetchpriority=high, decoding=async.

## MEASURED NUMBERS
None yet (first measurement in 9.6).
