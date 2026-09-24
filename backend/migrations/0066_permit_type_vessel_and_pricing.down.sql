-- Reverting drops per-foot pricing and the explicit vessel requirement. Any type using
-- per_foot falls back to reading price_cents as a flat fee (which would be the per-foot
-- RATE), so pair a down-migration with repricing those types by hand. Mooring types keep
-- requiring a vessel because that rule is still hardcoded on the mooring path.
ALTER TABLE permit_types
    DROP COLUMN IF EXISTS requires_vessel,
    DROP COLUMN IF EXISTS pricing_mode,
    DROP COLUMN IF EXISTS minimum_charge_cents;
