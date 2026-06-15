-- Permit-type expiration & renewal policy (slice 2a: config + per-grant expiry).
-- A permit type declares how its permits expire (expiration_mode) and whether they
-- renew. The default 'billing_period' reproduces today's behavior (expiry computed from
-- the billing period), so existing + newly-seeded types are UNCHANGED until edited.
--   billing_period    = expiry from the billing period (today's behavior; default).
--   none              = the permit never expires (NULL period_end).
--   interval          = grant date + expiration_interval_months.
--   calendar_year_end = Dec 31 of the grant year.
-- renewable / renewal_grace_days configure renewal (the renewal action + the daily
-- expiration sweep are LATER slices; these columns are stored config for them).
ALTER TABLE permit_types
  ADD COLUMN expiration_mode text NOT NULL DEFAULT 'billing_period'
    CHECK (expiration_mode IN ('billing_period','none','interval','calendar_year_end')),
  ADD COLUMN expiration_interval_months integer NOT NULL DEFAULT 0,
  ADD COLUMN renewable boolean NOT NULL DEFAULT false,
  ADD COLUMN renewal_grace_days integer NOT NULL DEFAULT 0;
