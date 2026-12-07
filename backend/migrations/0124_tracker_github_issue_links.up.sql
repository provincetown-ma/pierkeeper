-- Tracker #354: link an idea or feedback item to one or more GitHub issues (created from
-- the item or linked by number), showing each issue's live progress from the GitHub mirror.
-- Platform table with no RLS (harbor_app receives grants via 0005 default privileges).

CREATE TABLE tracker_item_github_issues (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id             uuid NOT NULL REFERENCES tracker_items(id) ON DELETE CASCADE,
  github_issue_number integer NOT NULL CHECK (github_issue_number >= 1),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, github_issue_number)
);
CREATE INDEX tracker_item_github_issues_item ON tracker_item_github_issues (item_id, created_at, id);
CREATE INDEX tracker_item_github_issues_gh ON tracker_item_github_issues (github_issue_number);

ALTER TABLE tracker_item_events DROP CONSTRAINT tracker_item_events_kind_check;
ALTER TABLE tracker_item_events ADD CONSTRAINT tracker_item_events_kind_check
  CHECK (kind IN ('created', 'changed', 'link_added', 'link_removed', 'file_added', 'file_removed', 'imported',
                  'github_issue_created', 'github_issue_linked', 'github_issue_unlinked'));
