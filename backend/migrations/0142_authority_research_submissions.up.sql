-- Research submissions from external agents (#425).
-- Platform table with no tenant_id and no RLS. harbor_app receives default CRUD grants
-- from migration 0005.
CREATE TABLE authority_research_submissions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  town_geoid       text NOT NULL REFERENCES towns(geoid) ON DELETE CASCADE,
  api_key_id       uuid REFERENCES tracker_api_keys(id) ON DELETE SET NULL,
  actor_name       text NOT NULL DEFAULT '',
  submitted_at     timestamptz NOT NULL DEFAULT now(),
  facts_proposed   integer NOT NULL DEFAULT 0 CHECK (facts_proposed >= 0),
  facts_confirmed  integer NOT NULL DEFAULT 0 CHECK (facts_confirmed >= 0),
  fields_proposed  integer NOT NULL DEFAULT 0 CHECK (fields_proposed >= 0),
  not_found_fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(not_found_fields) = 'array'),
  notes            text NOT NULL DEFAULT '',
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object')
);

CREATE INDEX idx_authority_research_submissions_town_submitted
  ON authority_research_submissions (town_geoid, submitted_at DESC);

CREATE INDEX idx_authority_research_submissions_submitted
  ON authority_research_submissions (submitted_at DESC);
