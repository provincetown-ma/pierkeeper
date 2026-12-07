-- An "imported" event becomes the "created" event of its item.
UPDATE tracker_item_events SET kind = 'created' WHERE kind = 'imported';
ALTER TABLE tracker_item_events DROP CONSTRAINT tracker_item_events_kind_check;
ALTER TABLE tracker_item_events ADD CONSTRAINT tracker_item_events_kind_check
  CHECK (kind IN ('created', 'changed', 'link_added', 'link_removed', 'file_added', 'file_removed'));
ALTER TABLE tracker_comments DROP COLUMN origin_key;
ALTER TABLE tracker_items DROP COLUMN origin_key;
DROP TABLE tracker_instance;
