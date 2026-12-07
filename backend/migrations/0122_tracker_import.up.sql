-- The tracker, export and import (#333): a file copies items from one instance to a different
-- instance, for example from the staging tracker to the production tracker. The two instances
-- share no database and no credentials.
--
-- tracker_instance holds one row: the id of this instance. A file names the instance that made
-- it, so an import knows its own items.
CREATE TABLE tracker_instance (
  id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  one  boolean NOT NULL DEFAULT true UNIQUE CHECK (one)
);
INSERT INTO tracker_instance DEFAULT VALUES;

-- The key of an imported item or comment in the instance that it came from, for example
-- "<instance id>#12" or "github:arelplane/harbormaster#305". A second import of the same key
-- updates the item, or skips the comment.
ALTER TABLE tracker_items ADD COLUMN origin_key text UNIQUE
  CHECK (origin_key IS NULL OR (origin_key <> '' AND length(origin_key) <= 200));
ALTER TABLE tracker_comments ADD COLUMN origin_key text UNIQUE
  CHECK (origin_key IS NULL OR (origin_key <> '' AND length(origin_key) <= 200));

-- The history of an item that an import added starts with "imported": where it came from.
ALTER TABLE tracker_item_events DROP CONSTRAINT tracker_item_events_kind_check;
ALTER TABLE tracker_item_events ADD CONSTRAINT tracker_item_events_kind_check
  CHECK (kind IN ('created', 'changed', 'link_added', 'link_removed', 'file_added', 'file_removed', 'imported'));
