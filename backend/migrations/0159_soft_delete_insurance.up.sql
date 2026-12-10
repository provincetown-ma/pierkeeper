-- 0159: Soft delete for insurance_policies.
-- Deleting an insurance policy sets removed_at instead of removing the row so historical
-- vessels, permits, and evidence records preserve their links while owners can restore policies.

ALTER TABLE insurance_policies ADD COLUMN removed_at timestamptz;
