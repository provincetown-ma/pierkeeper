-- name: CreateCharge :one
INSERT INTO charges (tenant_id, holder_user_id, kind, permit_id, application_id, description, amount_cents, gl_code)
VALUES ($1, $2, $3, sqlc.narg(permit_id), sqlc.narg(application_id), $4, $5, $6)
RETURNING id;

-- name: ListChargesForTenant :many
SELECT id, holder_user_id, kind, permit_id, application_id, description, amount_cents, gl_code, status, method, reference, paid_at, created_at
FROM charges
WHERE (sqlc.narg(status)::text IS NULL OR status = sqlc.narg(status))
ORDER BY created_at DESC;

-- name: ListChargesByHolder :many
SELECT id, holder_user_id, kind, permit_id, application_id, description, amount_cents, gl_code, status, method, reference, paid_at, created_at
FROM charges
WHERE holder_user_id = $1
ORDER BY created_at DESC;

-- name: RecordChargePayment :exec
UPDATE charges SET status='paid', method=$2, reference=$3, paid_at=now(), recorded_by=sqlc.narg(recorded_by)
WHERE id=$1 AND status='owed';

-- name: VoidCharge :exec
UPDATE charges SET status='void' WHERE id=$1 AND status='owed';

-- name: VoidOwedWaitlistChargesForApplication :exec
UPDATE charges SET status='void' WHERE application_id=$1 AND kind='waitlist_fee' AND status='owed';

-- name: GetPermitTypeWaitlistFee :one
SELECT waitlist_fee_cents, gl_code, name FROM permit_types WHERE id=$1;
