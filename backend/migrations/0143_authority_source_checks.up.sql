-- Authority research source monitoring (#426).
-- Platform tables with no tenant_id and no RLS. harbor_app receives default CRUD grants
-- from migration 0005 without widening grants on towns.

CREATE TABLE authority_sources (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  url             text NOT NULL UNIQUE CHECK (url ~* '^https?://[^[:space:]]+$'),
  etag            text,
  last_modified   text,
  content_hash    text,
  content_type    text NOT NULL DEFAULT '',
  format          text NOT NULL DEFAULT '' CHECK (format IN ('', 'html', 'pdf')),
  last_status     integer,
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  error_count     integer NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_authority_sources_last_checked
  ON authority_sources (last_checked_at);

CREATE TABLE authority_research_state (
  town_geoid            text PRIMARY KEY REFERENCES towns(geoid) ON DELETE CASCADE,
  source_changed_at     timestamptz,
  source_change_reason  text,
  research_requested_at timestamptz,
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_authority_research_state_queued
  ON authority_research_state (research_requested_at, source_changed_at)
  WHERE research_requested_at IS NOT NULL OR source_changed_at IS NOT NULL;
