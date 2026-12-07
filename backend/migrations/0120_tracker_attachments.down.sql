DELETE FROM tracker_item_events WHERE kind IN ('file_added', 'file_removed');
ALTER TABLE tracker_item_events DROP CONSTRAINT tracker_item_events_kind_check;
ALTER TABLE tracker_item_events ADD CONSTRAINT tracker_item_events_kind_check
  CHECK (kind IN ('created', 'changed', 'link_added', 'link_removed'));
DROP TABLE tracker_attachments;
