-- Typed evidence records (tenant-scoped; run inside WithTenantTx so forced RLS applies).

-- name: InsertEvidenceRecord :one
INSERT INTO evidence_records (
  tenant_id, evidence_kind, subject_kind, subject_id,
  document_id, insurance_policy_id, issuer, effective_on, expires_on, notes,
  verification_state, checked_by_user_id, checked_by_identity_id, checked_at,
  submitted_by_user_id, submitted_by_identity_id
)
VALUES (
  sqlc.arg(tenant_id), sqlc.arg(evidence_kind), sqlc.arg(subject_kind), sqlc.arg(subject_id),
  sqlc.narg(document_id), sqlc.narg(insurance_policy_id), sqlc.arg(issuer),
  sqlc.narg(effective_on), sqlc.narg(expires_on), sqlc.arg(notes),
  sqlc.arg(verification_state), sqlc.narg(checked_by_user_id), sqlc.narg(checked_by_identity_id), sqlc.narg(checked_at),
  sqlc.narg(submitted_by_user_id), sqlc.narg(submitted_by_identity_id)
)
RETURNING *;

-- name: GetEvidenceRecord :one
SELECT * FROM evidence_records WHERE id = $1;

-- name: GetEvidenceRecordForUpdate :one
SELECT * FROM evidence_records WHERE id = $1 FOR UPDATE;

-- name: MarkEvidenceChecked :one
UPDATE evidence_records
SET verification_state = 'checked',
    checked_by_user_id = sqlc.narg(checked_by_user_id),
    checked_by_identity_id = sqlc.narg(checked_by_identity_id),
    checked_at = sqlc.arg(checked_at),
    updated_at = now()
WHERE id = sqlc.arg(id) AND superseded_at IS NULL
RETURNING *;

-- name: UpdateEvidenceMetadata :one
UPDATE evidence_records
SET issuer = sqlc.arg(issuer),
    effective_on = sqlc.narg(effective_on),
    expires_on = sqlc.narg(expires_on),
    notes = sqlc.arg(notes),
    updated_at = now()
WHERE id = sqlc.arg(id) AND superseded_at IS NULL
RETURNING *;

-- name: SupersedeEvidenceRecord :one
UPDATE evidence_records
SET superseded_at = sqlc.arg(superseded_at),
    superseded_by_id = sqlc.arg(superseded_by_id),
    updated_at = now()
WHERE id = sqlc.arg(id) AND superseded_at IS NULL
RETURNING *;

-- name: ListEvidenceBySubject :many
SELECT * FROM evidence_records
WHERE subject_kind = sqlc.arg(subject_kind)
  AND subject_id = sqlc.arg(subject_id)
  AND (sqlc.narg(evidence_kind)::text IS NULL OR evidence_kind = sqlc.narg(evidence_kind))
  AND (sqlc.arg(include_superseded)::boolean OR superseded_at IS NULL)
ORDER BY created_at DESC, id DESC;

-- name: GetPermitForEvidence :one
SELECT id, holder_user_id, application_id, mooring_id
FROM permits
WHERE id = $1;
