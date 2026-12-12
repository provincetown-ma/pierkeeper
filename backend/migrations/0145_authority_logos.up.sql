-- Authority logos: store, approve, and serve official municipal logos (#445).
-- Platform table with no tenant_id and no RLS.

CREATE TABLE authority_logos (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  town_geoid           text NOT NULL REFERENCES towns(geoid) ON DELETE CASCADE,
  state                text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed', 'approved', 'rejected', 'superseded', 'removed')),
  storage_key          text NOT NULL CHECK (btrim(storage_key) <> ''),
  content_type         text NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/svg+xml')),
  byte_size            bigint NOT NULL CHECK (byte_size > 0),
  sha256               text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  width                integer CHECK (width IS NULL OR width > 0),
  height               integer CHECK (height IS NULL OR height > 0),
  source_url           text CHECK (source_url IS NULL OR source_url ~* '^https?://[^[:space:]]+$'),
  source_kind          text CHECK (source_kind IS NULL OR source_kind IN ('official', 'state', 'vendor_portal')),
  linked_from_url      text CHECK (linked_from_url IS NULL OR linked_from_url ~* '^https?://[^[:space:]]+$'),
  proposer_api_key_id  uuid REFERENCES tracker_api_keys(id) ON DELETE SET NULL,
  proposer_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  proposer_name        text NOT NULL DEFAULT '',
  reviewer_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  reviewer_name        text NOT NULL DEFAULT '',
  reviewed_at          timestamptz,
  rejection_reason     text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- Enforce at most one approved logo and one proposed logo per town_geoid.
CREATE UNIQUE INDEX idx_authority_logos_approved_town
  ON authority_logos (town_geoid)
  WHERE state = 'approved';

CREATE UNIQUE INDEX idx_authority_logos_proposed_town
  ON authority_logos (town_geoid)
  WHERE state = 'proposed';

CREATE INDEX idx_authority_logos_town_state
  ON authority_logos (town_geoid, state, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON authority_logos TO harbor_app;
