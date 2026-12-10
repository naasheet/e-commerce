ALTER TABLE orders ADD COLUMN idempotency_key text;
CREATE UNIQUE INDEX orders_idempotency_idx ON orders (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX orders_pending_idx ON orders (created_at) WHERE status = 'pending_payment';

ALTER TABLE seller_orders ADD COLUMN tracking_number text;

ALTER TABLE payments
  ADD COLUMN refunded_paise bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT payments_refunded_check CHECK (refunded_paise >= 0 AND refunded_paise <= amount_paise);

CREATE TYPE refund_status AS ENUM ('requested', 'processing', 'processed', 'failed', 'rejected');

CREATE TABLE refund_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id           uuid NOT NULL REFERENCES orders (id),
  payment_id         uuid NOT NULL REFERENCES payments (id),
  amount_paise       bigint NOT NULL CHECK (amount_paise > 0),
  reason             text NOT NULL,
  status             refund_status NOT NULL DEFAULT 'requested',
  razorpay_refund_id text UNIQUE,
  -- null when the system raised it, or the refund was made in the Razorpay dashboard
  requested_by       uuid REFERENCES users (id),
  decided_by         uuid REFERENCES users (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  processed_at       timestamptz
);
CREATE INDEX refund_requests_order_idx  ON refund_requests (order_id);
CREATE INDEX refund_requests_status_idx ON refund_requests (status, created_at);
