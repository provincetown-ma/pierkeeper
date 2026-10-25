-- The server's own OIDC issuer for workload identity federation with the Claude API
-- (internal/workloadid). Each running server makes an ECDSA P-256 signing key in memory and
-- never stores its private half. This table holds only the PUBLIC keys, which the issuer's
-- JWKS (GET /oidc/jwks.json) serves so Anthropic can verify the server's identity tokens.
-- A platform table (no tenant, no RLS): a public key is not a secret.
CREATE TABLE oidc_signing_keys (
  kid        text PRIMARY KEY,
  public_jwk jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX oidc_signing_keys_expires_at ON oidc_signing_keys (expires_at);

GRANT SELECT, INSERT, DELETE ON oidc_signing_keys TO harbor_app;
