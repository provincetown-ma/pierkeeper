ALTER TABLE tracker_items DROP CONSTRAINT tracker_items_status_check;

UPDATE tracker_items
SET status = 'ready_to_promote', verified = false
WHERE status = 'in_review' AND verified = true;

UPDATE tracker_items
SET status = 'staging_review'
WHERE status = 'in_review';

ALTER TABLE tracker_items
  ADD CONSTRAINT tracker_items_status_check
  CHECK (status IN ('backlog', 'refinement', 'ready', 'in_progress', 'staging_review', 'ready_to_promote', 'done', 'will_not_do', 'duplicate'));
