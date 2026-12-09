-- Bounded mooring field definitions (tenant-scoped; run inside WithTenantTx so RLS applies).

-- name: ListMooringFieldDefinitions :many
SELECT id, tenant_id, key, label, field_type, required, options, sort_order, archived, created_at, updated_at
FROM mooring_field_definitions
WHERE (sqlc.arg(include_archived)::boolean OR NOT archived)
ORDER BY sort_order, key, id;

-- name: GetMooringFieldDefinition :one
SELECT id, tenant_id, key, label, field_type, required, options, sort_order, archived, created_at, updated_at
FROM mooring_field_definitions
WHERE id = $1;

-- name: GetMooringFieldDefinitionByKey :one
SELECT id, tenant_id, key, label, field_type, required, options, sort_order, archived, created_at, updated_at
FROM mooring_field_definitions
WHERE key = $1;

-- name: CreateMooringFieldDefinition :one
INSERT INTO mooring_field_definitions (
  tenant_id, key, label, field_type, required, options, sort_order, archived
) VALUES (
  $1, $2, $3, $4, $5, $6, $7, $8
)
RETURNING id, tenant_id, key, label, field_type, required, options, sort_order, archived, created_at, updated_at;

-- name: UpdateMooringFieldDefinition :one
UPDATE mooring_field_definitions
SET label      = $2,
    field_type = $3,
    required   = $4,
    options    = $5,
    sort_order = $6,
    archived   = $7,
    updated_at = now()
WHERE id = $1
RETURNING id, tenant_id, key, label, field_type, required, options, sort_order, archived, created_at, updated_at;
