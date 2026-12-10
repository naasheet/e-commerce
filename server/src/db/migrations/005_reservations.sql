-- sold_qty only moves when a sale is paid for, so units held but not yet paid must be
-- counted too, or any number of people could hold the same flash sale units.
ALTER TABLE flash_sales
  ADD COLUMN reserved_qty integer NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT flash_sales_claimed_check CHECK (sold_qty + reserved_qty <= sale_qty);

-- A checkout hold can be extended once.
ALTER TABLE stock_reservations ADD COLUMN extended boolean NOT NULL DEFAULT false;

-- Per-user limit: active and converted units for one sale.
CREATE INDEX stock_reservations_sale_user_idx ON stock_reservations (flash_sale_id, user_id)
  WHERE flash_sale_id IS NOT NULL AND status IN ('active', 'converted');
