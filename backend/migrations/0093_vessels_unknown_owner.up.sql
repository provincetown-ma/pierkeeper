-- Discovered vessels have no owner identity. Visibility still requires a town usage link.
ALTER TABLE vessels ALTER COLUMN identity_id DROP NOT NULL;
ALTER TABLE vessels ADD CONSTRAINT vessels_unknown_owner_no_insurance
  CHECK (identity_id IS NOT NULL OR insurance_policy_id IS NULL);
