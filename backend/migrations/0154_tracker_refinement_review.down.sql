UPDATE tracker_items SET status = 'refinement' WHERE status = 'refinement_review';
UPDATE tracker_item_transitions SET status = 'refinement' WHERE status = 'refinement_review';

ALTER TABLE tracker_items DROP CONSTRAINT tracker_items_status_check;
ALTER TABLE tracker_items ADD CONSTRAINT tracker_items_status_check CHECK (status IN
  ('backlog', 'refinement', 'ready', 'in_progress', 'staging_review', 'ready_to_promote',
   'done', 'will_not_do', 'duplicate'));

ALTER TABLE tracker_item_transitions DROP CONSTRAINT tracker_item_transitions_status_check;
ALTER TABLE tracker_item_transitions ADD CONSTRAINT tracker_item_transitions_status_check CHECK (status IN
  ('backlog', 'refinement', 'ready', 'in_progress', 'staging_review', 'ready_to_promote',
   'done', 'will_not_do', 'duplicate'));
