ALTER TABLE permit_types
  DROP COLUMN expiration_mode,
  DROP COLUMN expiration_interval_months,
  DROP COLUMN renewable,
  DROP COLUMN renewal_grace_days;
