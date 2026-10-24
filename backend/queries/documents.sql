-- name: InsertDocument :one
INSERT INTO documents (identity_id, tenant_id, storage_key, original_filename, content_type, size_bytes, expiry_date)
VALUES ($1, sqlc.narg(tenant_id), $2, $3, $4, $5, sqlc.narg(expiry_date))
RETURNING *;

-- name: GetDocument :one
SELECT * FROM documents WHERE id = $1;

-- name: DeleteDocumentOwned :execrows
-- Owner-scoped delete, refused once finalized (part of an approved permit's record). The rows
-- affected disambiguate for the caller: 0 = not found / not the owner / already finalized.
DELETE FROM documents WHERE id = $1 AND identity_id = $2 AND finalized_at IS NULL;

-- name: FinalizeDocuments :exec
-- Lock the given documents (now part of an approved permit's record) so the owner can't delete
-- them. Idempotent; already-finalized rows are left untouched.
UPDATE documents SET finalized_at = now() WHERE id = ANY($1::uuid[]) AND finalized_at IS NULL;

-- name: ListDocumentsByOwner :many
SELECT * FROM documents WHERE identity_id = $1 ORDER BY created_at DESC;

-- name: DocumentReferencedInTenant :one
-- Usage-link authorization for the HM document-review download: true iff the document id is a value
-- in any of THIS tenant's applications' or permits' field_values (a single doc-id string, or one of
-- a multi-file array), OR it is the certificate of an insurance policy linked to a vessel used at
-- this tenant. RLS scopes the application and permit tables to the current tenant, so it can't
-- leak another municipality's references.
SELECT EXISTS (
  SELECT 1 FROM permit_applications pa, jsonb_each(pa.field_values) kv
  WHERE kv.value = to_jsonb($1::text) OR kv.value @> to_jsonb($1::text)
  UNION ALL
  SELECT 1 FROM permits pm, jsonb_each(pm.field_values) kv
  WHERE kv.value = to_jsonb($1::text) OR kv.value @> to_jsonb($1::text)
  UNION ALL
  SELECT 1 FROM insurance_policies ip
  JOIN vessels v ON v.insurance_policy_id = ip.id
  WHERE ip.document_id::text = $1 AND v.id IN (
    SELECT pa.vessel_id FROM permit_applications pa WHERE pa.vessel_id IS NOT NULL
    UNION
    SELECT pm_pa.vessel_id FROM permits pm
      JOIN permit_applications pm_pa ON pm_pa.id = pm.application_id
      WHERE pm_pa.vessel_id IS NOT NULL
  )
) AS referenced;
