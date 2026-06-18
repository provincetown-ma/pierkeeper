-- 0047_vessels_global.down.sql — drop only the additive columns.
ALTER TABLE vessels DROP COLUMN IF EXISTS vessel_type_slug;
ALTER TABLE vessels DROP COLUMN IF EXISTS vessel_type_name;
ALTER TABLE vessels DROP COLUMN IF EXISTS identity_id;
