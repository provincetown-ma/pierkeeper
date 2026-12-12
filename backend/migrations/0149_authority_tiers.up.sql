ALTER TABLE tenants
  ADD COLUMN tier text NOT NULL DEFAULT 'free'
    CONSTRAINT tenants_tier_check CHECK (tier IN ('free', 'standard', 'custom')),
  ADD COLUMN transaction_fee_cents integer NOT NULL DEFAULT 100
    CONSTRAINT tenants_transaction_fee_cents_check CHECK (transaction_fee_cents >= 0),
  ADD COLUMN features jsonb NOT NULL DEFAULT '{"chart":true,"townSheet":true,"messaging":true,"waitlists":true,"permits":true}'::jsonb
    CONSTRAINT tenants_features_check CHECK (
      jsonb_typeof(features) = 'object'
      AND features ?& ARRAY['chart', 'townSheet', 'messaging', 'waitlists', 'permits']
      AND jsonb_typeof(features->'chart') = 'boolean'
      AND jsonb_typeof(features->'townSheet') = 'boolean'
      AND jsonb_typeof(features->'messaging') = 'boolean'
      AND jsonb_typeof(features->'waitlists') = 'boolean'
      AND jsonb_typeof(features->'permits') = 'boolean'
    );
