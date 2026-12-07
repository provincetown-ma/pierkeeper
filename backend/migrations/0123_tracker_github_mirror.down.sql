DROP TABLE IF EXISTS tracker_github_sync_state;
DROP TABLE IF EXISTS tracker_github_pull_requests;

UPDATE tracker_items SET source = 'import' WHERE source = 'github';

ALTER TABLE tracker_items DROP CONSTRAINT tracker_items_source_check;
ALTER TABLE tracker_items ADD CONSTRAINT tracker_items_source_check
  CHECK (source IN ('console', 'feedback', 'import'));

ALTER TABLE tracker_items
  DROP COLUMN IF EXISTS github_url,
  DROP COLUMN IF EXISTS github_assignees,
  DROP COLUMN IF EXISTS github_state;
