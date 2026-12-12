ALTER TABLE tenants
  DROP CONSTRAINT IF EXISTS tenants_features_check,
  DROP CONSTRAINT IF EXISTS tenants_transaction_fee_cents_check,
  DROP CONSTRAINT IF EXISTS tenants_tier_check,
  DROP COLUMN IF EXISTS features,
  DROP COLUMN IF EXISTS transaction_fee_cents,
  DROP COLUMN IF EXISTS tier;
