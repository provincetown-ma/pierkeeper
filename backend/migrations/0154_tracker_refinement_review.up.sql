-- Split the tracker refinement column into refinement (AI pass) and refinement_review
-- (human approval into ready).

ALTER TABLE tracker_items DROP CONSTRAINT tracker_items_status_check;
ALTER TABLE tracker_items ADD CONSTRAINT tracker_items_status_check CHECK (status IN
  ('backlog', 'refinement', 'refinement_review', 'ready', 'in_progress', 'staging_review',
   'ready_to_promote', 'done', 'will_not_do', 'duplicate'));

ALTER TABLE tracker_item_transitions DROP CONSTRAINT tracker_item_transitions_status_check;
ALTER TABLE tracker_item_transitions ADD CONSTRAINT tracker_item_transitions_status_check CHECK (status IN
  ('backlog', 'refinement', 'refinement_review', 'ready', 'in_progress', 'staging_review',
   'ready_to_promote', 'done', 'will_not_do', 'duplicate'));
