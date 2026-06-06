-- Capacity-driven waitlists: richer per-type policy. waitlist_open is kept (deprecated)
-- and dropped in a later migration once all readers move to waitlist_mode.
ALTER TABLE permit_types
  ADD COLUMN waitlist_mode        text NOT NULL DEFAULT 'none'
    CHECK (waitlist_mode IN ('none','always','when_full')),
  ADD COLUMN capacity_mode        text NOT NULL DEFAULT 'unlimited'
    CHECK (capacity_mode IN ('unlimited','fixed','inventory')),
  ADD COLUMN capacity             integer NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  ADD COLUMN waitlist_auto_offer  boolean NOT NULL DEFAULT false;
UPDATE permit_types SET waitlist_mode = 'always' WHERE waitlist_open = true;
-- (waitlist_open=false rows keep waitlist_mode='none', capacity_mode='unlimited' defaults)
