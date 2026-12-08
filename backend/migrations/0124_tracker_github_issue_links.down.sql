DROP TABLE IF EXISTS tracker_item_github_issues;

UPDATE tracker_item_events
SET kind = CASE
  WHEN kind IN ('github_issue_created', 'github_issue_linked') THEN 'link_added'
  WHEN kind = 'github_issue_unlinked' THEN 'link_removed'
  ELSE kind
END
WHERE kind IN ('github_issue_created', 'github_issue_linked', 'github_issue_unlinked');

ALTER TABLE tracker_item_events DROP CONSTRAINT tracker_item_events_kind_check;
ALTER TABLE tracker_item_events ADD CONSTRAINT tracker_item_events_kind_check
  CHECK (kind IN ('created', 'changed', 'link_added', 'link_removed', 'file_added', 'file_removed', 'imported'));
