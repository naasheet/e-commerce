# Baseline (chunk 8.1, 2026-12-11)

State of `chunk/08-cleanup` when it was branched from `main` (including the uncommitted chunk 7 work).

## Fresh database run

- `npm run migrate` on an empty database: 001 to 007 applied, no errors.
- `npm run seed`: ok (2 staff, 3 sellers, 5 customers).
- `npm test` on an empty test database: **78 tests, 27 suites, 78 pass, 0 fail, 0 skipped, 0 todo** (about 17 s).

## Failing tests

None.

## TODOs in code

None. There are no `TODO`, `FIXME`, `XXX`, `HACK` or `shortcut:` comments in `server/src`, `server/tests`, `client/src` or `scripts`.

## Removal list: group cart / split payment

### Whole files and folders to delete

Server
- `server/src/modules/group-carts/` (`routes.js`, `service.js`, `repo.js`, `payments.js`, `shares.js`, `events.js`)
- `server/src/jobs/groupDeadline.js` (worker: closes groups past their payment deadline, locks group orders, calls `sendQueuedRefunds`)
- `server/tests/group.test.js` (9 tests: suites `shares`, `membership and editing`, `real time`, `split payment`)

Client
- `client/src/pages/GroupCart.jsx`, `client/src/pages/Groups.jsx`, `client/src/pages/JoinGroup.jsx`
- `client/src/features/groups/` (`AddToGroup.jsx`, `GroupCheckout.jsx`, `Items.jsx`, `Members.jsx`, `Payment.jsx`, `ShareLink.jsx`, `groups.module.css`, `useGroup.js`)
  - **Except `toasts.js`**: `components/Toaster.jsx` and `context/SocketContext.jsx` import it. Move it (for example to `client/src/components/`) or drop the toaster too.

### Routes (`/api/group-carts`, mounted in `server/src/app.js:50`)

| Method | Path |
|---|---|
| GET, POST | `/` |
| POST | `/join/:token` |
| GET, PATCH | `/:id` |
| POST | `/:id/invite`, `/:id/lock`, `/:id/unlock`, `/:id/checkout`, `/:id/pay` |
| DELETE | `/:id/members/:userId` |
| POST, PATCH, DELETE | `/:id/items`, `/:id/items/:itemId` |

Client routes in `client/src/App.jsx:36-38`: `/groups`, `/groups/:id`, `/g/:token`.

### Socket events

- Client to server: `group:watch`, `group:unwatch` (`server/src/sockets/index.js:26-27`, handlers 99-113).
- Server to client: `group:presence`, `group:member_joined`, `group:member_left`, `group:item_added`, `group:item_updated`, `group:item_removed`, `group:locked`, `group:unlocked`, `group:checkout_started`, `group:payment_update`, `group:completed`, `group:cancelled`, `group:updated`.
- Room `group:<id>`: `groupRoom` in `server/src/sockets/rooms.js:2`.

### Migrations

- `server/src/db/migrations/007_group_carts.sql` (adds `name`, `max_members`, `version` to `group_carts`).
- `001_core_schema.sql` also carries the feature: enums `group_cart_status`, `split_mode`, `group_member_role`, the `'group_cart'` value of `reservation_source`; tables `group_carts`, `group_cart_members`, `group_cart_items`; `orders.group_cart_id` (+ `orders_group_cart_idx`, `group_carts_order_fk`); `stock_reservations.group_cart_id` (+ its CHECK and index). Removing it needs a new `008_drop_group_carts.sql` (editing 001/007 breaks the migration checksums on existing databases).
- Keep `payments.payer_user_id`: ordinary payments use it too.

### Edits in shared files

Server
- `server/src/app.js:13,50`: import and mount of `groupCartRoutes`.
- `server/src/index.js:4,20,25`: start/stop of `startGroupDeadlines`.
- `server/src/config/env.js:30` and `server/.env.example`: `GROUP_PAYMENT_SECONDS`.
- `server/src/modules/auth/permissions.js:2`: `group_cart:manage:own`.
- `server/src/sockets/index.js:9,12,26-27,46-51,99-113,128,158-159`: group repo import, events, presence, `socket.data.groups`.
- `server/src/sockets/rooms.js:2`: `groupRoom`.
- `server/src/modules/payments/finalize.js:5,30-31,74`: `captureShare` branch and `groupCartId` guard.
- `server/src/modules/payments/service.js:6,51`: `failShare`.
- `server/src/modules/refunds/service.js:4,23,70-76,91,137-` : `announce`, group branches, `sendQueuedRefunds` (only caller is the group deadline worker).
- `server/src/modules/refunds/repo.js:58-`: `listAutomatic` (group-only).
- `server/src/modules/orders/repo.js:3,20,26-30`: `group_cart_id` column and filter.
- `server/src/modules/orders/service.js:145`: group comment/branch.
- `server/src/modules/inventory/service.js:79,101` and `inventory/repo.js:56,62,65`: `groupCartId` on reservations.
- `server/src/jobs/paymentReconciliation.js:27`: `AND group_cart_id IS NULL`.
- `server/src/db/seed/seed.js:206`: truncates group tables.

Client
- `client/src/App.jsx:8,9,11,36-38`: group pages and routes.
- `client/src/components/UserMenu.jsx:36`: "Group carts" link.
- `client/src/pages/Cart.jsx:18,30`: "shop together" links.
- `client/src/pages/Product.jsx:5,89`: `AddToGroup`.
- `client/src/context/SocketContext.jsx:3,41-42,51`: `group:cancelled` toast.
- `client/src/components/Toaster.jsx:2`: imports `features/groups/toasts.js`.

Docs
- `docs/PROGRESS.md`: chunk 7 section (from line 354) and the `group:<id>` room note at line 313.

### Not part of the feature (keep)

Live stock and viewers (`sockets/stockUpdates.js`, `presence.js`, `tokenBucket.js`, `emitter.js`, `features/live/`, `useLiveStock`, `useViewers`, `useOnScreen`, `tests/sockets.test.js`), `AddressFields.jsx`, the toaster itself, and `splitBySeller` in orders (per-seller order split, not split payment).

## Gaps against CLAUDE.md (not yet in the repo)

For later chunks to pick up; nothing here is fixed in 8.1.

- Packages not installed: `ioredis`, `@socket.io/redis-adapter`, `rate-limit-redis`, `compression`, `nodemailer` (server); `@tanstack/react-query` (client). No Redis anywhere yet.
- Folders missing: `server/src/lib/`, `client/src/ui/`, `client/src/styles/` (no `tokens.css`), `client/src/api/keys.js`, `/loadtest`, `docs/DEPLOY.md`, Docker Compose files.
- `group-carts`, `refunds` and `inventory` have no `controller.js` (group-carts routes call the service directly).
- Client fetches with `useApi` (a `useEffect` hook), not TanStack Query.
- Presence and socket rate limits are in process memory (`sockets/presence.js`, `tokenBucket.js`), not Redis.
- Local tools: Node 24.14 (engines `>=20.19`), PostgreSQL 16.16.
