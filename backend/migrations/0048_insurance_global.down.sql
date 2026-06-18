-- 0048_insurance_global.down.sql — drop only the additive column.
ALTER TABLE insurance_policies DROP COLUMN IF EXISTS identity_id;
