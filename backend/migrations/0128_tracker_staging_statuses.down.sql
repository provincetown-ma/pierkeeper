ALTER TABLE tracker_items DROP CONSTRAINT tracker_items_status_check;

UPDATE tracker_items
SET status = 'in_review', verified = true
WHERE status = 'ready_to_promote';

UPDATE tracker_items
SET status = 'in_review'
WHERE status = 'staging_review';

ALTER TABLE tracker_items
  ADD CONSTRAINT tracker_items_status_check
  CHECK (status IN ('backlog', 'refinement', 'ready', 'in_progress', 'in_review', 'done', 'will_not_do', 'duplicate'));
