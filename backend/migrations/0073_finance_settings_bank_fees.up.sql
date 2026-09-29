-- Per-method processing fees and the cap on what the municipality covers.
--
-- ach_fee_*: Stripe's fee for a US bank payment (0.8%, capped at $5.00 by default).
-- contribution_cap_cents: the most the municipality covers per payment in absorb mode.
--   NULL = the municipality covers the whole fee (the absorb behaviour before this change).
--   0    = the municipality covers nothing.
--   Never collapse NULL and 0: they are opposite rules.
ALTER TABLE finance_settings
  ADD COLUMN ach_fee_percent_bp int NOT NULL DEFAULT 80
    CHECK (ach_fee_percent_bp >= 0 AND ach_fee_percent_bp < 10000),
  ADD COLUMN ach_fee_fixed_cents int NOT NULL DEFAULT 0 CHECK (ach_fee_fixed_cents >= 0),
  ADD COLUMN ach_fee_cap_cents int NOT NULL DEFAULT 500 CHECK (ach_fee_cap_cents >= 0),
  ADD COLUMN contribution_cap_cents int NULL
    CHECK (contribution_cap_cents IS NULL OR contribution_cap_cents >= 0);
