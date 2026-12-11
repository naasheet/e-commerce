ALTER TABLE group_carts
  ADD COLUMN name        text NOT NULL DEFAULT 'Group cart',
  ADD COLUMN max_members integer NOT NULL DEFAULT 10 CHECK (max_members BETWEEN 2 AND 50),
  -- Goes up with every change, so a browser can tell that it has missed one.
  ADD COLUMN version     integer NOT NULL DEFAULT 0;
