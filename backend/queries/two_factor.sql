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

-- name: TakeFactorAttempt :one
-- Reserve one attempt before a check, in one statement, so parallel requests cannot skip the
-- count. No row comes back while the person is locked. An expired lock starts a new count.
INSERT INTO identity_factor_attempts (identity_id, failures, locked_until)
VALUES (sqlc.arg(identity_id), 1, NULL)
ON CONFLICT (identity_id) DO UPDATE
SET failures = CASE WHEN identity_factor_attempts.locked_until IS NOT NULL THEN 1
                    ELSE identity_factor_attempts.failures + 1 END,
    locked_until = NULL
WHERE identity_factor_attempts.locked_until IS NULL
   OR identity_factor_attempts.locked_until <= sqlc.arg(now)::timestamptz
RETURNING failures;

-- name: LockFactorAttempts :exec
INSERT INTO identity_factor_attempts (identity_id, failures, locked_until)
VALUES (sqlc.arg(identity_id), 0, sqlc.arg(lock_until)::timestamptz)
ON CONFLICT (identity_id) DO UPDATE SET failures = 0, locked_until = EXCLUDED.locked_until;

-- name: ClearFactorFailures :exec
-- A success clears the count. It never removes a lock that is in force.
DELETE FROM identity_factor_attempts
WHERE identity_id = sqlc.arg(identity_id)
  AND (locked_until IS NULL OR locked_until <= sqlc.arg(now)::timestamptz);

-- name: LockEmailCodeSends :exec
-- Serialize the sends of email codes for one person until the transaction ends.
SELECT pg_advisory_xact_lock(hashtextextended('two_factor_email_code:' || sqlc.arg(identity_id)::uuid::text, 0));

-- name: GetTenantTwoFactorPolicy :one
-- The policy of one town. The server reads it on each request, never from the resolver cache.
SELECT two_factor_employees, two_factor_customers FROM tenants WHERE id = $1;

-- name: SetTenantTwoFactorPolicy :one
UPDATE tenants SET two_factor_employees = sqlc.arg(employees), two_factor_customers = sqlc.arg(customers)
WHERE id = sqlc.arg(id)
RETURNING two_factor_employees, two_factor_customers;

-- name: ListTownFactorKinds :many
-- The kinds of factor of each person in the town of the transaction (RLS on users). Never a
-- label or a secret (issue #635).
SELECT u.id AS user_id, array_agg(DISTINCT f.kind ORDER BY f.kind)::text[] AS kinds
FROM users u
JOIN identity_factors f ON f.identity_id = u.identity_id
GROUP BY u.id;

-- name: FactorKindsForIdentities :many
SELECT identity_id, array_agg(DISTINCT kind ORDER BY kind)::text[] AS kinds
FROM identity_factors
WHERE identity_id = ANY(sqlc.arg(ids)::uuid[])
GROUP BY identity_id;

-- name: ListTenantTwoFactorPolicies :many
SELECT id, slug, name, two_factor_employees, two_factor_customers FROM tenants ORDER BY name, slug;

-- name: DeleteIdentityEmailCodes :exec
DELETE FROM identity_email_codes WHERE identity_id = $1;

-- name: ResetFactorAttempts :exec
DELETE FROM identity_factor_attempts WHERE identity_id = $1;

-- ---------- passkeys (#633) ----------

-- name: InsertPasskeyFactor :one
INSERT INTO identity_factors (identity_id, kind, label, credential_id, public_key, sign_count, transports, aaguid, backup_eligible, backup_state)
VALUES (sqlc.arg(identity_id), 'passkey', sqlc.arg(label), sqlc.arg(credential_id), sqlc.arg(public_key), sqlc.arg(sign_count),
        sqlc.arg(transports)::text[], sqlc.arg(aaguid), sqlc.arg(backup_eligible), sqlc.arg(backup_state))
RETURNING id;

-- name: GetIdentityPasskeys :many
SELECT id, credential_id, public_key, sign_count, transports, aaguid, backup_eligible, backup_state
FROM identity_factors
WHERE identity_id = $1 AND kind = 'passkey'
ORDER BY created_at, id;

-- name: GetPasskeyOwner :one
-- The person of a passkey, for a sign-in with only a passkey.
SELECT identity_id FROM identity_factors WHERE credential_id = $1 AND kind = 'passkey';

-- name: AcceptPasskeyUse :execrows
-- Compare-and-set: save the new signature count only when the stored count did not change
-- since the check read it, so two parallel uses of one passkey cannot both pass on one count.
UPDATE identity_factors
SET sign_count = sqlc.arg(new_count), backup_state = sqlc.arg(backup_state), last_used_at = now()
WHERE id = sqlc.arg(id) AND kind = 'passkey' AND sign_count = sqlc.arg(old_count);

-- name: DeleteIdentityPasskeys :execrows
-- A password reset by an emailed link removes every passkey of the person (#633): a passkey
-- signs in alone, so a passkey that someone added with a stolen password must not survive it.
DELETE FROM identity_factors WHERE identity_id = $1 AND kind = 'passkey';
