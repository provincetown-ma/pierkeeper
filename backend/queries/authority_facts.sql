-- Authority facts (#424): open, typed fields with sources for every New England town.
-- Platform tables with no RLS: run via store.Queries() and store.WithTx, never WithTenantTx.

-- ---------- Field registry ----------

-- name: ListAuthorityFields :many
SELECT * FROM authority_fields
WHERE (sqlc.narg('state')::text IS NULL OR state = sqlc.narg('state')::text)
  AND (sqlc.narg('group_key')::text IS NULL OR group_key = sqlc.narg('group_key')::text)
  AND (sqlc.narg('only_public')::boolean IS NULL OR NOT sqlc.narg('only_public')::boolean OR is_public)
ORDER BY
  CASE group_key
    WHEN 'office' THEN 0
    WHEN 'moorings' THEN 1
    WHEN 'slips' THEN 2
    WHEN 'transient' THEN 3
    WHEN 'launch_ramp' THEN 4
    WHEN 'links' THEN 5
    ELSE 6
  END,
  sort_order ASC,
  key ASC;

-- name: GetAuthorityField :one
SELECT * FROM authority_fields WHERE key = $1;

-- name: LockAuthorityField :one
SELECT * FROM authority_fields WHERE key = $1 FOR UPDATE;

-- name: InsertAuthorityField :one
INSERT INTO authority_fields (
  key, label, group_key, value_type, unit, is_public, comparable, state, built_in, sort_order,
  proposer_identity_id, proposer_name
)
VALUES (
  $1, $2, $3, $4, sqlc.narg('unit'), $5, $6, 'proposed', false, $7,
  sqlc.narg('proposer_identity_id'), $8
)
RETURNING *;

-- name: ApproveAuthorityField :one
UPDATE authority_fields
SET state = 'approved',
    rejection_reason = NULL,
    reviewer_identity_id = sqlc.narg('reviewer_identity_id'),
    reviewer_name = $2,
    reviewed_at = now(),
    updated_at = now()
WHERE key = $1
RETURNING *;

-- name: RejectAuthorityField :one
UPDATE authority_fields
SET state = 'rejected',
    rejection_reason = sqlc.narg('rejection_reason'),
    reviewer_identity_id = sqlc.narg('reviewer_identity_id'),
    reviewer_name = $2,
    reviewed_at = now(),
    updated_at = now()
WHERE key = $1
RETURNING *;

-- ---------- Facts ----------

-- name: AuthorityTownExists :one
SELECT EXISTS (SELECT 1 FROM towns WHERE geoid = $1);

-- name: InsertAuthorityFact :one
INSERT INTO authority_facts (
  town_geoid, field_key, value, qualifiers, qualifier_key, display_order,
  source_url, source_kind, linked_from_url, quote, read_at, last_confirmed_at, confidence,
  state, auto_approved, edited_by_reviewer,
  proposer_identity_id, proposer_name,
  reviewer_identity_id, reviewer_name, reviewed_at
)
VALUES (
  $1, $2, $3, $4, $5, $6,
  $7, $8, sqlc.narg('linked_from_url'), $9, $10, sqlc.narg('last_confirmed_at'), sqlc.narg('confidence'),
  $11, $12, $13,
  sqlc.narg('proposer_identity_id'), $14,
  sqlc.narg('reviewer_identity_id'), $15, sqlc.narg('reviewed_at')
)
RETURNING *;

-- name: GetAuthorityFact :one
SELECT f.*,
  fld.label AS field_label, fld.group_key, fld.value_type, fld.unit, fld.is_public, fld.comparable, fld.state AS field_state,
  t.name AS town_name, t.state AS town_state
FROM authority_facts f
JOIN authority_fields fld ON fld.key = f.field_key
JOIN towns t ON t.geoid = f.town_geoid
WHERE f.id = $1;

-- name: LockAuthorityFact :one
SELECT * FROM authority_facts WHERE id = $1 FOR UPDATE;

-- name: LockAuthorityFactSlot :exec
SELECT pg_advisory_xact_lock(hashtextextended(
  sqlc.arg('town_geoid')::text || '|' || sqlc.arg('field_key')::text || '|' || sqlc.arg('qualifier_key')::text,
  0
));

-- name: LockApprovedAuthorityFactInSlot :one
SELECT * FROM authority_facts
WHERE town_geoid = $1 AND field_key = $2 AND qualifier_key = $3 AND state = 'approved'
FOR UPDATE;

-- name: ApproveAuthorityFact :one
UPDATE authority_facts
SET value = $2,
    qualifiers = $3,
    qualifier_key = $4,
    display_order = $5,
    source_url = $6,
    source_kind = $7,
    linked_from_url = sqlc.narg('linked_from_url'),
    quote = $8,
    confidence = sqlc.narg('confidence'),
    state = 'approved',
    auto_approved = $9,
    edited_by_reviewer = $10,
    rejection_reason = NULL,
    reviewer_identity_id = sqlc.narg('reviewer_identity_id'),
    reviewer_name = $11,
    reviewed_at = now(),
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: SupersedeAuthorityFact :one
UPDATE authority_facts
SET state = 'superseded',
    superseded_by_fact_id = $2,
    superseded_at = now(),
    updated_at = now()
WHERE id = $1 AND state = 'approved'
RETURNING *;

-- name: RejectAuthorityFact :one
UPDATE authority_facts
SET state = 'rejected',
    rejection_reason = sqlc.narg('rejection_reason'),
    reviewer_identity_id = sqlc.narg('reviewer_identity_id'),
    reviewer_name = $2,
    reviewed_at = now(),
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: UpdateAuthorityFactDisplayOrder :one
UPDATE authority_facts
SET display_order = $2,
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: ConfirmAuthorityFact :one
UPDATE authority_facts
SET last_confirmed_at = now(),
    read_at = COALESCE(sqlc.narg('read_at'), read_at),
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: ListAuthorityFactsByTown :many
SELECT f.*,
  fld.label AS field_label, fld.group_key, fld.value_type, fld.unit, fld.is_public, fld.comparable, fld.state AS field_state,
  fld.sort_order AS field_sort_order
FROM authority_facts f
JOIN authority_fields fld ON fld.key = f.field_key
WHERE f.town_geoid = $1
  AND (sqlc.narg('state')::text IS NULL OR f.state = sqlc.narg('state')::text)
  AND (sqlc.narg('group_key')::text IS NULL OR fld.group_key = sqlc.narg('group_key')::text)
  AND (sqlc.narg('field_key')::text IS NULL OR f.field_key = sqlc.narg('field_key')::text)
  AND (sqlc.narg('only_public')::boolean IS NULL OR NOT sqlc.narg('only_public')::boolean OR fld.is_public)
ORDER BY
  CASE fld.group_key
    WHEN 'office' THEN 0
    WHEN 'moorings' THEN 1
    WHEN 'slips' THEN 2
    WHEN 'transient' THEN 3
    WHEN 'launch_ramp' THEN 4
    WHEN 'links' THEN 5
    ELSE 6
  END,
  f.display_order ASC,
  fld.sort_order ASC,
  f.created_at ASC,
  f.id ASC;

-- name: ListApprovedAuthorityFactsByField :many
SELECT f.*,
  fld.label AS field_label, fld.group_key, fld.value_type, fld.unit, fld.is_public, fld.comparable,
  t.name AS town_name, t.state AS town_state
FROM authority_facts f
JOIN authority_fields fld ON fld.key = f.field_key
JOIN towns t ON t.geoid = f.town_geoid
WHERE f.field_key = $1
  AND f.state = 'approved'
  AND (sqlc.narg('town_state')::text IS NULL OR t.state = sqlc.narg('town_state')::text)
ORDER BY t.name ASC, t.state ASC, f.display_order ASC, f.created_at ASC, f.id ASC;

-- name: ListAuthorityFacts :many
SELECT f.*,
  fld.label AS field_label, fld.group_key, fld.value_type, fld.unit, fld.is_public, fld.comparable, fld.state AS field_state,
  t.name AS town_name, t.state AS town_state
FROM authority_facts f
JOIN authority_fields fld ON fld.key = f.field_key
JOIN towns t ON t.geoid = f.town_geoid
WHERE (sqlc.narg('town_geoid')::text IS NULL OR f.town_geoid = sqlc.narg('town_geoid')::text)
  AND (sqlc.narg('field_key')::text IS NULL OR f.field_key = sqlc.narg('field_key')::text)
  AND (sqlc.narg('group_key')::text IS NULL OR fld.group_key = sqlc.narg('group_key')::text)
  AND (sqlc.narg('state')::text IS NULL OR f.state = sqlc.narg('state')::text)
ORDER BY f.created_at DESC, f.id ASC
LIMIT 1000;

-- ---------- Research API (#425) ----------

-- name: ListResearchQueue :many
-- Returns non-customer, visible towns ordered for research agents.
-- Keeps a source_changed slot ready for #426 (false until #426 adds state).
SELECT
  t.geoid,
  t.name,
  t.state,
  t.suggested_slug,
  t.coastal,
  t.website,
  false::boolean AS source_changed,
  rs.last_researched_at
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
LEFT JOIN (
  SELECT town_geoid, MAX(submitted_at)::timestamptz AS last_researched_at
  FROM authority_research_submissions
  GROUP BY town_geoid
) rs ON rs.town_geoid = t.geoid
WHERE m.id IS NULL
  AND NOT t.hidden
ORDER BY
  CASE WHEN false THEN 0 ELSE 1 END,
  CASE
    WHEN t.state = 'MA' AND t.coastal THEN 0
    WHEN t.coastal THEN 1
    ELSE 2
  END,
  CASE WHEN rs.last_researched_at IS NULL THEN 0 ELSE 1 END,
  rs.last_researched_at ASC NULLS FIRST,
  t.name ASC,
  t.geoid ASC
LIMIT $1;

-- name: GetAuthorityTownBySlug :one
SELECT
  t.geoid,
  t.name,
  t.state,
  t.suggested_slug,
  t.census_kind,
  t.coastal,
  t.hidden,
  t.website,
  (m.id IS NOT NULL)::boolean AS is_customer,
  rs.last_researched_at
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
LEFT JOIN (
  SELECT town_geoid, MAX(submitted_at)::timestamptz AS last_researched_at
  FROM authority_research_submissions
  GROUP BY town_geoid
) rs ON rs.town_geoid = t.geoid
WHERE t.suggested_slug = $1;

-- name: InsertAuthorityResearchSubmission :one
INSERT INTO authority_research_submissions (
  town_geoid, api_key_id, actor_name, facts_proposed, facts_confirmed, fields_proposed,
  not_found_fields, notes, payload
)
VALUES (
  $1, sqlc.narg('api_key_id'), $2, $3, $4, $5,
  $6, $7, $8
)
RETURNING *;
