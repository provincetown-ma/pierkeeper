-- Store the GitHub issue description on mirrored tracker items (#441).
-- Platform table with no RLS (harbor_app receives grants via 0005 default privileges).

ALTER TABLE tracker_items
  ADD COLUMN github_body text NOT NULL DEFAULT '';
