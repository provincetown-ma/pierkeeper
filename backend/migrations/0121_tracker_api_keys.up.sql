-- The tracker, part 4 (#305): the API keys that agents use to read and move tracker items.
-- Platform data like tracker_items: no tenant_id and no RLS. A super user creates and revokes a
-- key through the RequireSuperAdmin routes. An agent sends the key to /api/v1/tracker/.
--
-- The server keeps only the SHA-256 hash of a key (hex), like the email tokens. The key has
-- 256 random bits, so a fast hash is enough. hint is the last 4 characters, to tell keys apart.
CREATE TABLE tracker_api_keys (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                    text NOT NULL CHECK (name <> '' AND length(name) <= 80),
  token_hash              text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  hint                    text NOT NULL CHECK (length(hint) = 4),
  -- The super user who made the key (NULL for a removed account) and a snapshot of the email.
  created_by_identity_id  uuid REFERENCES identities(id) ON DELETE SET NULL,
  created_by_name         text NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  last_used_at            timestamptz,
  -- Set when a super user revokes the key. A revoked key never works again.
  revoked_at              timestamptz,
  revoked_by_name         text,
  CONSTRAINT tracker_api_keys_revoked CHECK ((revoked_at IS NULL) = (revoked_by_name IS NULL))
);
CREATE INDEX tracker_api_keys_created ON tracker_api_keys (created_at DESC);
