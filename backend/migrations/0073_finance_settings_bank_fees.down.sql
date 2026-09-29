ALTER TABLE finance_settings
  DROP COLUMN IF EXISTS ach_fee_percent_bp,
  DROP COLUMN IF EXISTS ach_fee_fixed_cents,
  DROP COLUMN IF EXISTS ach_fee_cap_cents,
  DROP COLUMN IF EXISTS contribution_cap_cents;
