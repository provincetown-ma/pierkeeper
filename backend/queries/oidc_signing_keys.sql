-- name: InsertOIDCSigningKey :exec
INSERT INTO oidc_signing_keys (kid, public_jwk, expires_at) VALUES ($1, $2, $3);

-- name: ListLiveOIDCSigningKeys :many
-- The issuer's JWKS: every public key that has not expired, newest first.
SELECT kid, public_jwk FROM oidc_signing_keys WHERE expires_at > now() ORDER BY created_at DESC;

-- name: DeleteExpiredOIDCSigningKeys :execrows
DELETE FROM oidc_signing_keys WHERE expires_at <= now();
