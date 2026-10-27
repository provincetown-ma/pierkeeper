-- Dynamic tree entries accompany four section headings. Defaults remain in application code.
ALTER TABLE identities DROP CONSTRAINT admin_navigation_order_length;
ALTER TABLE identities ADD CONSTRAINT admin_navigation_order_length CHECK (cardinality(admin_navigation_order) <= 4096);
