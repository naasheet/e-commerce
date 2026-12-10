-- Core schema. Money columns are integer paise (bigint). gen_random_uuid() is built in.

CREATE TYPE user_role          AS ENUM ('customer', 'seller', 'support', 'admin');
CREATE TYPE seller_status      AS ENUM ('pending', 'approved', 'suspended');
CREATE TYPE product_status     AS ENUM ('draft', 'active', 'archived');
CREATE TYPE order_status       AS ENUM ('pending_payment', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded');
CREATE TYPE payment_status     AS ENUM ('created', 'captured', 'failed', 'refunded');
CREATE TYPE reservation_source AS ENUM ('checkout', 'flash_sale', 'group_cart');
CREATE TYPE reservation_status AS ENUM ('active', 'converted', 'released', 'expired');
CREATE TYPE group_cart_status  AS ENUM ('open', 'locked', 'awaiting_payments', 'completed', 'cancelled');
CREATE TYPE split_mode         AS ENUM ('owner_pays', 'split_by_items');
CREATE TYPE group_member_role  AS ENUM ('owner', 'member');

-- Accounts -------------------------------------------------------------------

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  name          text NOT NULL,
  phone         text,
  role          user_role NOT NULL DEFAULT 'customer',
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_role_idx ON users (role);

CREATE TABLE refresh_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

CREATE TABLE sellers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL UNIQUE REFERENCES users (id),
  store_name     text NOT NULL,
  slug           text NOT NULL UNIQUE,
  status         seller_status NOT NULL DEFAULT 'pending',
  commission_bps integer NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 10000),
  gstin          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sellers_status_idx ON sellers (status);

-- Catalog --------------------------------------------------------------------

CREATE TABLE categories (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name      text NOT NULL,
  slug      text NOT NULL UNIQUE,
  parent_id uuid REFERENCES categories (id),
  CHECK (parent_id <> id)
);
CREATE INDEX categories_parent_idx ON categories (parent_id);

CREATE TABLE products (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id      uuid NOT NULL REFERENCES sellers (id),
  category_id    uuid NOT NULL REFERENCES categories (id),
  title          text NOT NULL,
  slug           text NOT NULL UNIQUE,
  description    text NOT NULL DEFAULT '',
  price_paise    bigint NOT NULL CHECK (price_paise > 0),
  mrp_paise      bigint NOT NULL,
  images         jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(images) = 'array'),
  stock_on_hand  integer NOT NULL DEFAULT 0 CHECK (stock_on_hand >= 0),
  stock_reserved integer NOT NULL DEFAULT 0,
  status         product_status NOT NULL DEFAULT 'draft',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_mrp_check CHECK (mrp_paise >= price_paise),
  CONSTRAINT products_stock_reserved_check
    CHECK (stock_reserved >= 0 AND stock_reserved <= stock_on_hand)
);
CREATE INDEX products_seller_idx          ON products (seller_id);
CREATE INDEX products_category_status_idx ON products (category_id, status);
CREATE INDEX products_status_created_idx  ON products (status, created_at DESC);

CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE flash_sales (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id       uuid NOT NULL REFERENCES products (id),
  sale_price_paise bigint NOT NULL CHECK (sale_price_paise > 0),
  sale_qty         integer NOT NULL CHECK (sale_qty > 0),
  sold_qty         integer NOT NULL DEFAULT 0,
  per_user_limit   integer NOT NULL DEFAULT 1 CHECK (per_user_limit > 0),
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  created_by       uuid NOT NULL REFERENCES users (id),
  CHECK (sold_qty >= 0 AND sold_qty <= sale_qty),
  CHECK (ends_at > starts_at)
);
CREATE INDEX flash_sales_product_idx ON flash_sales (product_id);
CREATE INDEX flash_sales_window_idx  ON flash_sales (starts_at, ends_at);

-- Carts ----------------------------------------------------------------------

CREATE TABLE carts (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE cart_items (
  cart_id    uuid NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products (id),
  qty        integer NOT NULL CHECK (qty > 0),
  PRIMARY KEY (cart_id, product_id)
);
CREATE INDEX cart_items_product_idx ON cart_items (product_id);

-- Group carts and orders (they reference each other) -------------------------

CREATE TABLE group_carts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         uuid NOT NULL REFERENCES users (id),
  invite_token     text NOT NULL UNIQUE,
  status           group_cart_status NOT NULL DEFAULT 'open',
  split_mode       split_mode NOT NULL DEFAULT 'owner_pays',
  payment_deadline timestamptz,
  order_id         uuid,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX group_carts_owner_idx    ON group_carts (owner_id);
CREATE INDEX group_carts_order_idx    ON group_carts (order_id);
CREATE INDEX group_carts_deadline_idx ON group_carts (payment_deadline) WHERE status = 'awaiting_payments';

CREATE TABLE group_cart_members (
  group_cart_id uuid NOT NULL REFERENCES group_carts (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users (id),
  role          group_member_role NOT NULL DEFAULT 'member',
  joined_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_cart_id, user_id)
);
CREATE INDEX group_cart_members_user_idx ON group_cart_members (user_id);
CREATE UNIQUE INDEX group_cart_members_one_owner_idx ON group_cart_members (group_cart_id) WHERE role = 'owner';

CREATE TABLE group_cart_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_cart_id uuid NOT NULL REFERENCES group_carts (id) ON DELETE CASCADE,
  product_id    uuid NOT NULL REFERENCES products (id),
  added_by      uuid NOT NULL REFERENCES users (id),
  qty           integer NOT NULL CHECK (qty > 0),
  UNIQUE (group_cart_id, product_id, added_by)
);
CREATE INDEX group_cart_items_product_idx ON group_cart_items (product_id);

CREATE TABLE orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users (id),
  group_cart_id    uuid REFERENCES group_carts (id),
  status           order_status NOT NULL DEFAULT 'pending_payment',
  total_paise      bigint NOT NULL CHECK (total_paise >= 0),
  shipping_address jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_user_created_idx   ON orders (user_id, created_at DESC);
CREATE INDEX orders_status_created_idx ON orders (status, created_at DESC);
CREATE INDEX orders_group_cart_idx     ON orders (group_cart_id);

ALTER TABLE group_carts
  ADD CONSTRAINT group_carts_order_fk FOREIGN KEY (order_id) REFERENCES orders (id);

CREATE TABLE order_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         uuid NOT NULL REFERENCES orders (id),
  product_id       uuid NOT NULL REFERENCES products (id),
  seller_id        uuid NOT NULL REFERENCES sellers (id),
  qty              integer NOT NULL CHECK (qty > 0),
  unit_price_paise bigint NOT NULL CHECK (unit_price_paise >= 0),
  flash_sale_id    uuid REFERENCES flash_sales (id)
);
CREATE INDEX order_items_order_idx      ON order_items (order_id);
CREATE INDEX order_items_product_idx    ON order_items (product_id);
CREATE INDEX order_items_seller_idx     ON order_items (seller_id);
CREATE INDEX order_items_flash_sale_idx ON order_items (flash_sale_id) WHERE flash_sale_id IS NOT NULL;

CREATE TABLE seller_orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         uuid NOT NULL REFERENCES orders (id),
  seller_id        uuid NOT NULL REFERENCES sellers (id),
  subtotal_paise   bigint NOT NULL CHECK (subtotal_paise >= 0),
  commission_paise bigint NOT NULL CHECK (commission_paise >= 0),
  payout_paise     bigint NOT NULL CHECK (payout_paise >= 0),
  status           order_status NOT NULL DEFAULT 'pending_payment',
  UNIQUE (order_id, seller_id),
  CHECK (payout_paise = subtotal_paise - commission_paise)
);
CREATE INDEX seller_orders_seller_status_idx ON seller_orders (seller_id, status);

CREATE TABLE order_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   uuid NOT NULL REFERENCES orders (id),
  status     order_status NOT NULL,
  actor_id   uuid REFERENCES users (id),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_events_order_idx ON order_events (order_id, created_at);

CREATE TABLE stock_reservations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id    uuid NOT NULL REFERENCES products (id),
  user_id       uuid NOT NULL REFERENCES users (id),
  qty           integer NOT NULL CHECK (qty > 0),
  source        reservation_source NOT NULL,
  flash_sale_id uuid REFERENCES flash_sales (id),
  group_cart_id uuid REFERENCES group_carts (id),
  order_id      uuid REFERENCES orders (id),
  status        reservation_status NOT NULL DEFAULT 'active',
  expires_at    timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (source <> 'flash_sale' OR flash_sale_id IS NOT NULL),
  CHECK (source <> 'group_cart' OR group_cart_id IS NOT NULL)
);
-- The expiry worker scans only active reservations.
CREATE INDEX stock_reservations_expiry_idx     ON stock_reservations (expires_at) WHERE status = 'active';
CREATE INDEX stock_reservations_product_idx    ON stock_reservations (product_id, status);
CREATE INDEX stock_reservations_user_idx       ON stock_reservations (user_id, status);
CREATE INDEX stock_reservations_order_idx      ON stock_reservations (order_id);
CREATE INDEX stock_reservations_flash_sale_idx ON stock_reservations (flash_sale_id) WHERE flash_sale_id IS NOT NULL;
CREATE INDEX stock_reservations_group_cart_idx ON stock_reservations (group_cart_id) WHERE group_cart_id IS NOT NULL;

-- Payments -------------------------------------------------------------------

CREATE TABLE payments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            uuid NOT NULL REFERENCES orders (id),
  payer_user_id       uuid NOT NULL REFERENCES users (id),
  razorpay_order_id   text NOT NULL UNIQUE,
  razorpay_payment_id text UNIQUE,
  amount_paise        bigint NOT NULL CHECK (amount_paise > 0),
  status              payment_status NOT NULL DEFAULT 'created',
  raw                 jsonb,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_order_idx ON payments (order_id);
CREATE INDEX payments_payer_idx ON payments (payer_user_id);

CREATE TABLE webhook_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider     text NOT NULL,
  event_id     text NOT NULL UNIQUE,
  payload      jsonb NOT NULL,
  processed_at timestamptz
);

-- Audit log ------------------------------------------------------------------

-- actor_id has no foreign key on purpose: history must not depend on, or be
-- cascaded away with, the rows it describes.
CREATE TABLE audit_logs (
  id          bigserial PRIMARY KEY,
  actor_id    uuid,
  actor_role  text,
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  ip          inet,
  user_agent  text,
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx  ON audit_logs (entity_type, entity_id);
CREATE INDEX audit_logs_actor_idx   ON audit_logs (actor_id, created_at DESC);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);

CREATE FUNCTION reject_audit_log_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END $$;

-- Statement level, so the attempt fails even when it would match no rows.
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_log_change();
