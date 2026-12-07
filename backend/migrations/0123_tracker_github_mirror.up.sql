-- The GitHub mirror of the tracker (#353): every GitHub issue and pull request of the
-- repository appears in the tracker. Platform tables with no RLS (harbor_app receives grants via
-- 0005 default privileges).

ALTER TABLE tracker_items DROP CONSTRAINT tracker_items_source_check;
ALTER TABLE tracker_items ADD CONSTRAINT tracker_items_source_check
  CHECK (source IN ('console', 'feedback', 'import', 'github'));

ALTER TABLE tracker_items
  ADD COLUMN github_state text CHECK (github_state IS NULL OR github_state IN ('open', 'closed')),
  ADD COLUMN github_assignees text[] NOT NULL DEFAULT '{}',
  ADD COLUMN github_url text NOT NULL DEFAULT '';

-- The pull requests of the repository, updated on sync and on pull_request webhooks.
CREATE TABLE tracker_github_pull_requests (
  number                integer PRIMARY KEY CHECK (number >= 1),
  title                 text NOT NULL,
  state                 text NOT NULL CHECK (state IN ('open', 'merged', 'closed')),
  draft                 boolean NOT NULL DEFAULT false,
  head_ref              text NOT NULL,
  base_ref              text NOT NULL,
  author_login          text NOT NULL DEFAULT '',
  url                   text NOT NULL CHECK (url LIKE 'https://github.com/%'),
  linked_issue_numbers  integer[] NOT NULL DEFAULT '{}',
  created_at            timestamptz NOT NULL,
  updated_at            timestamptz NOT NULL,
  merged_at             timestamptz,
  closed_at             timestamptz
);
CREATE INDEX tracker_github_pull_requests_open_base
  ON tracker_github_pull_requests (base_ref, number DESC) WHERE state = 'open';
CREATE INDEX tracker_github_pull_requests_issues
  ON tracker_github_pull_requests USING GIN (linked_issue_numbers);

-- One-row sync state for the GitHub mirror.
CREATE TABLE tracker_github_sync_state (
  one            boolean PRIMARY KEY DEFAULT true CHECK (one),
  repo           text NOT NULL DEFAULT '',
  last_synced_at timestamptz,
  issues_synced  integer NOT NULL DEFAULT 0,
  prs_synced     integer NOT NULL DEFAULT 0
);
INSERT INTO tracker_github_sync_state (one) VALUES (true);
