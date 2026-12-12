-- Agent API keys get a scope: tracker or research (#423).
-- Platform table with no RLS. Existing keys get scope 'tracker'.

ALTER TABLE tracker_api_keys
  ADD COLUMN scope text NOT NULL DEFAULT 'tracker' CHECK (scope IN ('tracker', 'research'));
