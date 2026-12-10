-- A seller's flash sale is a request until an admin approves or rejects it.
CREATE TYPE flash_sale_status AS ENUM ('pending', 'approved', 'rejected');

ALTER TABLE flash_sales ADD COLUMN status flash_sale_status NOT NULL DEFAULT 'pending';

CREATE INDEX flash_sales_status_starts_idx ON flash_sales (status, starts_at);
