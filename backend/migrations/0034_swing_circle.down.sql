-- 0034_swing_circle.down.sql
-- Reverses 0034. Backfilled reserved_radius_m values are intentionally NOT un-set
-- (backfilled rows are indistinguishable from hand-edited ones; leaving them is
-- harmless). Only the schema additions reverse.
ALTER TABLE permit_applications DROP COLUMN IF EXISTS vessel_id;
ALTER TABLE harbor_settings DROP COLUMN IF EXISTS mooring_swing_allowance_m;
