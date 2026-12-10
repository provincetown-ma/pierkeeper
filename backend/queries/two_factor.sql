-- queries/two_factor.sql — two-factor sign-in (#632). Global tables (no RLS); run via WithTx/Queries.

-- name: ListIdentityFactors :many
SELECT id, identity_id, kind, label, created_at, last_used_at
FROM identity_factors
WHERE identity_id = $1
ORDER BY created_at, id;

-- name: GetIdentityTOTPFactors :many
SELECT id, secret_enc, key_version, last_step
FROM identity_factors
WHERE identity_id = $1 AND kind = 'totp'
ORDER BY created_at, id;

-- name: InsertTOTPFactor :one
INSERT INTO identity_factors (identity_id, kind, label, secret_enc, key_version, last_step)
VALUES ($1, 'totp', $2, $3, $4, $5)
RETURNING id;

-- name: InsertEmailFactor :one
INSERT INTO identity_factors (identity_id, kind, label)
VALUES ($1, 'email', $2)
RETURNING id;

-- name: AcceptTOTPStep :execrows
-- Compare-and-set: accept the step only when it is newer than the last accepted step, so
-- the same code (or an older one) never works twice, also in two parallel requests.
UPDATE identity_factors
SET last_step = sqlc.arg(step), last_used_at = now()
WHERE id = sqlc.arg(id) AND kind = 'totp' AND (last_step IS NULL OR last_step < sqlc.arg(step));

-- name: TouchFactorKind :exec
UPDATE identity_factors SET last_used_at = now() WHERE identity_id = $1 AND kind = $2;

-- name: DeleteIdentityFactor :one
DELETE FROM identity_factors WHERE id = $1 AND identity_id = $2
RETURNING kind;

-- name: DeleteAllIdentityFactors :exec
DELETE FROM identity_factors WHERE identity_id = $1;

-- name: CountIdentityFactors :one
SELECT count(*) FROM identity_factors WHERE identity_id = $1;

-- name: DeleteRecoveryCodes :exec
DELETE FROM identity_recovery_codes WHERE identity_id = $1;

-- name: InsertRecoveryCode :exec
INSERT INTO identity_recovery_codes (identity_id, code_hash) VALUES ($1, $2);

-- name: UseRecoveryCode :execrows
UPDATE identity_recovery_codes SET used_at = now()
WHERE identity_id = $1 AND code_hash = $2 AND used_at IS NULL;

-- name: CountUnusedRecoveryCodes :one
SELECT count(*) FROM identity_recovery_codes WHERE identity_id = $1 AND used_at IS NULL;

-- name: InsertEmailCode :exec
INSERT INTO identity_email_codes (identity_id, code_hash, expires_at) VALUES ($1, $2, $3);

-- name: EmailCodeSendStats :one
-- How many codes the person got in the last hour, and when the newest one was made.
SELECT count(*) FILTER (WHERE created_at > sqlc.arg(since)::timestamptz)::bigint AS last_hour,
       COALESCE(max(created_at), 'epoch'::timestamptz)::timestamptz AS newest
FROM identity_email_codes
WHERE identity_id = sqlc.arg(identity_id);

-- name: LatestEmailCode :one
SELECT id, code_hash, expires_at
FROM identity_email_codes
WHERE identity_id = $1 AND consumed_at IS NULL
ORDER BY created_at DESC, id DESC
LIMIT 1
FOR UPDATE;

-- name: ConsumeEmailCodes :exec
-- A used code ends every code the person has, so an older code never works afterwards.
UPDATE identity_email_codes SET consumed_at = now() WHERE identity_id = $1 AND consumed_at IS NULL;

-- name: GetFactorAttempts :one
SELECT failures, locked_until FROM identity_factor_attempts WHERE identity_id = $1;

-- name: RecordFactorFailure :one
-- Count one failure. The fifth failure locks the person until locked_until and restarts the count.
INSERT INTO identity_factor_attempts (identity_id, failures, locked_until)
VALUES (sqlc.arg(identity_id), 1, NULL)
ON CONFLICT (identity_id) DO UPDATE
SET failures = CASE WHEN identity_factor_attempts.failures + 1 >= sqlc.arg(max_failures)::int THEN 0
                    ELSE identity_factor_attempts.failures + 1 END,
    locked_until = CASE WHEN identity_factor_attempts.failures + 1 >= sqlc.arg(max_failures)::int THEN sqlc.arg(lock_until)::timestamptz
                        ELSE identity_factor_attempts.locked_until END
RETURNING failures, locked_until;

-- name: ClearFactorFailures :exec
DELETE FROM identity_factor_attempts WHERE identity_id = $1;
