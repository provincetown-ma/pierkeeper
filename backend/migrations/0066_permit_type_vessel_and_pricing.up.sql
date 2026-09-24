-- Two related permit-type capabilities.
--
-- 1. requires_vessel — whether applying for this type means naming a boat. Plenty of
--    types need one and have no spatial mooring: kayak rack, dry storage, dock space,
--    dinghy dock. Until now vessel intake was hardcoded to spatial_mode='mooring', which
--    conflated "is placed on the harbor map" with "is about a boat". They are
--    independent, so this is its own flag.
--
-- 2. Per-foot pricing. price_cents is reinterpreted by pricing_mode:
--      'flat'     -> price_cents is the whole fee (existing behavior, the default)
--      'per_foot' -> price_cents is the rate PER FOOT of the vessel's LOA
--    minimum_charge_cents is the floor municipal schedules usually carry ("$8/ft,
--    minimum $200"); 0 means no floor. per_foot is only coherent when requires_vessel
--    is true — otherwise there is no length to price from — and the service enforces
--    that pairing on create/update.
--
-- Existing rows default to flat/no-minimum, so every current permit type keeps charging
-- exactly what it charges today until an HM opts in.
ALTER TABLE permit_types
    ADD COLUMN requires_vessel boolean NOT NULL DEFAULT false,
    ADD COLUMN pricing_mode text NOT NULL DEFAULT 'flat'
        CHECK (pricing_mode IN ('flat', 'per_foot')),
    ADD COLUMN minimum_charge_cents integer NOT NULL DEFAULT 0
        CHECK (minimum_charge_cents >= 0);

-- Mooring types already require vessel name/type/LOA at submit, so mark them explicitly
-- rather than leaving that requirement implied by spatial_mode. Behavior is unchanged;
-- the rule simply moves out of the code and onto the row.
UPDATE permit_types SET requires_vessel = true WHERE spatial_mode = 'mooring';
