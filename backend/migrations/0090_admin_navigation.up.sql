-- Personal menu preferences belong to the global account, not a municipality.
ALTER TABLE identities ADD COLUMN admin_navigation_order text[] NOT NULL DEFAULT '{}';
ALTER TABLE identities ADD CONSTRAINT admin_navigation_order_length CHECK (cardinality(admin_navigation_order) <= 16);
