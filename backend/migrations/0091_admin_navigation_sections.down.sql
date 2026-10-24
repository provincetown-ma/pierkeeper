-- Older clients understand link order, without section markers.
UPDATE identities SET admin_navigation_order = array_remove(array_remove(array_remove(admin_navigation_order, 'section:work'), 'section:setup'), 'section:platform');
ALTER TABLE identities DROP CONSTRAINT admin_navigation_order_length;
ALTER TABLE identities ADD CONSTRAINT admin_navigation_order_length CHECK (cardinality(admin_navigation_order) <= 16);
