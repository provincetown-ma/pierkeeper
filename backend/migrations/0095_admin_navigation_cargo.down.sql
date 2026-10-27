-- Remove entries the old server cannot read, preserving existing section/link placement.
UPDATE identities SET admin_navigation_order = ARRAY(
  SELECT entry FROM unnest(admin_navigation_order) WITH ORDINALITY AS saved(entry, position)
  WHERE entry <> 'section:cargo' AND entry NOT LIKE 'inventory:%' ORDER BY position
);
ALTER TABLE identities DROP CONSTRAINT admin_navigation_order_length;
ALTER TABLE identities ADD CONSTRAINT admin_navigation_order_length CHECK (cardinality(admin_navigation_order) <= 19);
