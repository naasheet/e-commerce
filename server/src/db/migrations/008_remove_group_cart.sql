-- Removes group carts and split payment. Safe on a database with data: held stock goes back,
-- unfinished group orders are cancelled and their captured shares queued for an admin to refund.
-- Payment rows stay as history.

LOCK TABLE orders, seller_orders, stock_reservations, products, flash_sales, payments, refund_requests
  IN EXCLUSIVE MODE;

-- 1. Give back stock (and flash sale stock) still held for group carts.
UPDATE products p
   SET stock_reserved = p.stock_reserved - r.qty
  FROM (SELECT product_id, sum(qty) AS qty FROM stock_reservations
         WHERE source = 'group_cart' AND status = 'active' GROUP BY product_id) r
 WHERE p.id = r.product_id;

UPDATE flash_sales f
   SET reserved_qty = f.reserved_qty - r.qty
  FROM (SELECT flash_sale_id, sum(qty) AS qty FROM stock_reservations
         WHERE source = 'group_cart' AND status = 'active' AND flash_sale_id IS NOT NULL
         GROUP BY flash_sale_id) r
 WHERE f.id = r.flash_sale_id;

UPDATE stock_reservations SET status = 'released' WHERE source = 'group_cart' AND status = 'active';

-- 2. Cancel group orders still waiting for shares; captured shares go to the admin refund queue.
CREATE TEMP TABLE closing_group_orders ON COMMIT DROP AS
  SELECT id, status FROM orders WHERE group_cart_id IS NOT NULL AND status = 'pending_payment';

UPDATE orders SET status = 'cancelled' WHERE id IN (SELECT id FROM closing_group_orders);
UPDATE seller_orders SET status = 'cancelled' WHERE order_id IN (SELECT id FROM closing_group_orders);
UPDATE payments SET status = 'failed' WHERE order_id IN (SELECT id FROM closing_group_orders) AND status = 'created';

INSERT INTO order_events (order_id, status, note)
SELECT id, 'cancelled', 'Group carts were retired before everyone paid' FROM closing_group_orders;

INSERT INTO refund_requests (order_id, payment_id, amount_paise, reason)
SELECT p.order_id, p.id, p.amount_paise - p.refunded_paise - COALESCE(o.open, 0),
       'Group carts were retired before everyone paid'
  FROM payments p
  LEFT JOIN (SELECT payment_id, sum(amount_paise) AS open FROM refund_requests
              WHERE status IN ('requested', 'processing', 'failed') GROUP BY payment_id) o ON o.payment_id = p.id
 WHERE p.order_id IN (SELECT id FROM closing_group_orders)
   AND p.status = 'captured'
   AND p.amount_paise - p.refunded_paise - COALESCE(o.open, 0) > 0;

INSERT INTO audit_logs (action, entity_type, entity_id, before, after)
SELECT 'order.cancel', 'order', id::text, jsonb_build_object('status', status),
       jsonb_build_object('status', 'cancelled', 'reason', 'group carts removed')
  FROM closing_group_orders;

-- 3. Group refunds the deadline worker was sending: no worker sends them now, so they wait
--    for an admin. Resending is safe: it first looks for a refund Razorpay already made.
UPDATE refund_requests r
   SET status = 'failed'
  FROM orders o
 WHERE o.id = r.order_id AND o.group_cart_id IS NOT NULL
   AND r.requested_by IS NULL AND r.status = 'processing';

-- 4. Drop the schema. Dropping a column also drops its indexes, foreign keys and checks.
UPDATE stock_reservations SET source = 'checkout' WHERE source = 'group_cart';
ALTER TABLE stock_reservations DROP COLUMN group_cart_id;
ALTER TABLE orders DROP COLUMN group_cart_id;
DROP TABLE group_cart_items, group_cart_members, group_carts;
DROP TYPE group_cart_status, split_mode, group_member_role;

-- The flash sale check compares against the old type, so it is rebuilt around the change.
ALTER TABLE stock_reservations DROP CONSTRAINT stock_reservations_check;
ALTER TYPE reservation_source RENAME TO reservation_source_old;
CREATE TYPE reservation_source AS ENUM ('checkout', 'flash_sale');
ALTER TABLE stock_reservations
  ALTER COLUMN source TYPE reservation_source USING source::text::reservation_source,
  ADD CONSTRAINT stock_reservations_flash_sale_check CHECK (source <> 'flash_sale' OR flash_sale_id IS NOT NULL);
DROP TYPE reservation_source_old;
