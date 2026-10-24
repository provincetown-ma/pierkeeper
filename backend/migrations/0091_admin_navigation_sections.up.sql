-- Three persistent headings share the personal navigation order with its sixteen links.
ALTER TABLE identities DROP CONSTRAINT admin_navigation_order_length;
ALTER TABLE identities ADD CONSTRAINT admin_navigation_order_length CHECK (cardinality(admin_navigation_order) <= 19);
