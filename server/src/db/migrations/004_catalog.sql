-- Contact number given in the seller application.
ALTER TABLE sellers ADD COLUMN phone text;

-- Full-text search: title matches rank above description matches.
ALTER TABLE products ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', description), 'B')
) STORED;

CREATE INDEX products_search_idx ON products USING gin (search_vector);
