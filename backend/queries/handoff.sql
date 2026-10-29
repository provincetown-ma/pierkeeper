-- queries/handoff.sql — cross-host auth handoff tokens (non-RLS; run via store.Queries()).
-- A logged-in identity at the apex mints a one-time, tenant-bound, short-TTL token; the target
-- tenant host consumes it to mint a fresh host-scoped session (cookies are host-scoped).

-- name: InsertHandoffToken :exec
INSERT INTO auth_handoff_tokens (token_hash, identity_id, tenant_id, expires_at, test_login_grant, test_login_expires_at)
VALUES ($1, $2, $3, $4, $5, $6);

-- name: ConsumeHandoffToken :one
UPDATE auth_handoff_tokens SET used_at = now()
WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
RETURNING identity_id, tenant_id, test_login_grant, test_login_expires_at;
