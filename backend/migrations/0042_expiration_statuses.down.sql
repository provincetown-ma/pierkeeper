-- Reverse 0042. Drop the freed-mooring offer pointer first (it references moorings), then
-- narrow the moorings status CHECK back to 0014's set. Any of the new statuses must be
-- rewritten to 'inactive' BEFORE narrowing the CHECK so the old constraint is satisfiable
-- (mirrors 0026/0037's down precedent of rewriting orphaned rows before re-adding a narrower
-- constraint).
ALTER TABLE permit_applications DROP COLUMN offered_mooring_id;

UPDATE moorings SET status = 'inactive'
  WHERE status IN ('expired_reserved','expired','removed','derelict');

ALTER TABLE moorings DROP CONSTRAINT moorings_status_check;
ALTER TABLE moorings ADD CONSTRAINT moorings_status_check
  CHECK (status IN ('available','applied_for','assigned','inactive'));
