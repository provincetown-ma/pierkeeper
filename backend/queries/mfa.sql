-- queries/mfa.sql — multi-factor authentication on global identities (non-RLS; run via WithTx/Queries).

-- name: GetIdentityMFA :one
SELECT i.id,
       COALESCE(ie.email, '')::text AS email,
       COALESCE(i.phone, '')::text AS phone,
       COALESCE(i.display_name, '')::text AS display_name,
       i.is_platform_admin,
       COALESCE(i.mfa_method, '')::text AS mfa_method,
       i.mfa_totp_secret_enc,
       i.mfa_enabled_at,
       i.mfa_reset_scheduled_at
FROM identities i
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE i.id = $1;

-- name: EnableIdentityMFA :exec
UPDATE identities
SET mfa_method = $2,
    mfa_totp_secret_enc = $3,
    mfa_enabled_at = now(),
    mfa_reset_scheduled_at = NULL
WHERE id = $1;

-- name: DisableIdentityMFA :exec
UPDATE identities
SET mfa_method = NULL,
    mfa_totp_secret_enc = NULL,
    mfa_enabled_at = NULL,
    mfa_reset_scheduled_at = NULL
WHERE id = $1;

-- name: ScheduleIdentityMFAReset :exec
UPDATE identities
SET mfa_reset_scheduled_at = $2
WHERE id = $1 AND mfa_method IS NOT NULL;

-- name: ClearIdentityMFAReset :exec
UPDATE identities
SET mfa_reset_scheduled_at = NULL
WHERE id = $1;

-- name: CreateMFAChallenge :one
INSERT INTO identity_mfa_challenges (identity_id, method, code_hash, expires_at)
VALUES ($1, $2, $3, $4)
RETURNING id, identity_id, method, code_hash, attempts, expires_at, consumed_at, created_at;

-- name: GetLatestMFAChallenge :one
SELECT id, identity_id, method, code_hash, attempts, expires_at, consumed_at, created_at
FROM identity_mfa_challenges
WHERE identity_id = $1 AND method = $2 AND consumed_at IS NULL
ORDER BY created_at DESC
LIMIT 1
FOR UPDATE;

-- name: IncrementMFAChallengeAttempts :exec
UPDATE identity_mfa_challenges
SET attempts = attempts + 1
WHERE id = $1;

-- name: ConsumeMFAChallenge :exec
UPDATE identity_mfa_challenges
SET consumed_at = now()
WHERE id = $1 AND consumed_at IS NULL;
