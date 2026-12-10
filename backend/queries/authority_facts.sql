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
    last_confirmed_at = COALESCE(last_confirmed_at, now()),
    updated_at = now()
WHERE id = $1
RETURNING *;

-- name: UpdateApprovedAuthorityFact :one
UPDATE authority_facts
SET value = $2,
    qualifiers = $3,
    qualifier_key = $4,
    source_url = $5,
    source_kind = $6,
    linked_from_url = sqlc.narg('linked_from_url'),
    quote = $7,
    edited_by_reviewer = true,
    reviewer_identity_id = sqlc.narg('reviewer_identity_id'),
    reviewer_name = $8,
    reviewed_at = now(),
    last_confirmed_at = now(),
    updated_at = now()
WHERE id = $1 AND state = 'approved'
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
-- Prioritizes "Research again" and "Source changed", then coastal MA, other coastal NE,
-- inland towns, never researched / oldest researched (> 30 days ago cleanly), then name and geoid.
SELECT
  t.geoid,
  t.name,
  t.state,
  t.suggested_slug,
  t.coastal,
  t.website,
  COALESCE(st.source_changed_at IS NOT NULL OR st.research_requested_at IS NOT NULL, false)::boolean AS source_changed,
  st.source_change_reason,
  st.research_requested_at,
  rs.last_researched_at
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
LEFT JOIN authority_research_state st ON st.town_geoid = t.geoid
LEFT JOIN (
  SELECT town_geoid, MAX(submitted_at)::timestamptz AS last_researched_at
  FROM authority_research_submissions
  GROUP BY town_geoid
) rs ON rs.town_geoid = t.geoid
WHERE m.id IS NULL
  AND NOT t.hidden
ORDER BY
  CASE
    WHEN st.research_requested_at IS NOT NULL THEN 0
    WHEN st.source_changed_at IS NOT NULL THEN 1
    ELSE 2
  END,
  CASE
    WHEN t.state = 'MA' AND t.coastal THEN 0
    WHEN t.coastal THEN 1
    ELSE 2
  END,
  CASE
    WHEN rs.last_researched_at IS NULL THEN 0
    WHEN rs.last_researched_at <= now() - interval '30 days' THEN 1
    ELSE 2
  END,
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

-- ---------- Daily source checks (#426) ----------

-- name: TryAuthoritySourceCheckLock :one
SELECT pg_try_advisory_lock(hashtextextended('authority_source_checker', 0))::boolean;

-- name: ReleaseAuthoritySourceCheckLock :exec
SELECT pg_advisory_unlock(hashtextextended('authority_source_checker', 0));

-- name: ListApprovedFactSources :many
SELECT DISTINCT f.town_geoid, f.source_url
FROM authority_facts f
WHERE f.state = 'approved'
ORDER BY f.source_url ASC, f.town_geoid ASC;

-- name: ListApprovedFactSourcesByTown :many
SELECT
  f.source_url,
  COUNT(*)::bigint AS fact_count,
  MAX(f.last_confirmed_at)::timestamptz AS last_confirmed_at
FROM authority_facts f
WHERE f.town_geoid = $1 AND f.state = 'approved'
GROUP BY f.source_url
ORDER BY f.source_url ASC;

-- name: ListAuthoritySourcesByURLs :many
SELECT * FROM authority_sources
WHERE url = ANY(sqlc.arg('urls')::text[]);

-- name: ListDueAuthoritySources :many
SELECT DISTINCT
  f.source_url,
  s.id AS source_id,
  s.etag,
  s.last_modified,
  s.content_hash,
  s.content_type,
  s.format,
  s.last_status,
  s.last_checked_at,
  s.last_changed_at,
  s.error_count,
  s.last_error
FROM authority_facts f
LEFT JOIN authority_sources s ON s.url = f.source_url
WHERE f.state = 'approved'
  AND (s.last_checked_at IS NULL OR s.last_checked_at <= now() - interval '23 hours')
ORDER BY s.last_checked_at ASC NULLS FIRST, f.source_url ASC;

-- name: GetAuthoritySourceByURL :one
SELECT * FROM authority_sources WHERE url = $1;

-- name: RecordAuthoritySourceUnchanged :one
INSERT INTO authority_sources (
  url, etag, last_modified, content_hash, content_type, format,
  last_status, last_checked_at, error_count, last_error, updated_at
)
VALUES (
  $1, sqlc.narg('etag'), sqlc.narg('last_modified'), sqlc.narg('content_hash'), $2, $3,
  $4, now(), 0, NULL, now()
)
ON CONFLICT (url) DO UPDATE SET
  etag = COALESCE(EXCLUDED.etag, authority_sources.etag),
  last_modified = COALESCE(EXCLUDED.last_modified, authority_sources.last_modified),
  content_hash = COALESCE(EXCLUDED.content_hash, authority_sources.content_hash),
  content_type = CASE WHEN EXCLUDED.content_type <> '' THEN EXCLUDED.content_type ELSE authority_sources.content_type END,
  format = CASE WHEN EXCLUDED.format <> '' THEN EXCLUDED.format ELSE authority_sources.format END,
  last_status = EXCLUDED.last_status,
  last_checked_at = now(),
  error_count = 0,
  last_error = NULL,
  updated_at = now()
RETURNING *;

-- name: RecordAuthoritySourceChanged :one
INSERT INTO authority_sources (
  url, etag, last_modified, content_hash, content_type, format,
  last_status, last_checked_at, last_changed_at, error_count, last_error, updated_at
)
VALUES (
  $1, sqlc.narg('etag'), sqlc.narg('last_modified'), sqlc.narg('content_hash'), $2, $3,
  $4, now(), now(), 0, NULL, now()
)
ON CONFLICT (url) DO UPDATE SET
  etag = EXCLUDED.etag,
  last_modified = EXCLUDED.last_modified,
  content_hash = EXCLUDED.content_hash,
  content_type = EXCLUDED.content_type,
  format = EXCLUDED.format,
  last_status = EXCLUDED.last_status,
  last_checked_at = now(),
  last_changed_at = now(),
  error_count = 0,
  last_error = NULL,
  updated_at = now()
RETURNING *;

-- name: RecordAuthoritySourceError :one
INSERT INTO authority_sources (
  url, last_status, last_checked_at, error_count, last_error, updated_at
)
VALUES (
  $1, sqlc.narg('last_status'), now(), 1, sqlc.narg('last_error'), now()
)
ON CONFLICT (url) DO UPDATE SET
  last_status = CASE
    WHEN authority_sources.last_checked_at IS NULL OR authority_sources.last_checked_at <= now() - interval '23 hours'
    THEN EXCLUDED.last_status
    ELSE authority_sources.last_status
  END,
  last_error = CASE
    WHEN authority_sources.last_checked_at IS NULL OR authority_sources.last_checked_at <= now() - interval '23 hours'
    THEN EXCLUDED.last_error
    ELSE authority_sources.last_error
  END,
  error_count = CASE
    WHEN authority_sources.last_checked_at IS NULL OR authority_sources.last_checked_at <= now() - interval '23 hours'
    THEN authority_sources.error_count + 1
    ELSE authority_sources.error_count
  END,
  last_checked_at = CASE
    WHEN authority_sources.last_checked_at IS NULL OR authority_sources.last_checked_at <= now() - interval '23 hours'
    THEN now()
    ELSE authority_sources.last_checked_at
  END,
  updated_at = now()
RETURNING *;

-- name: ConfirmAuthorityFactsBySourceURLs :exec
UPDATE authority_facts
SET last_confirmed_at = now(),
    updated_at = now()
WHERE state = 'approved'
  AND source_url = ANY(sqlc.arg('source_urls')::text[]);

-- name: MarkAuthoritiesSourceChanged :exec
INSERT INTO authority_research_state (town_geoid, source_changed_at, source_change_reason, updated_at)
SELECT g, now(), sqlc.arg('reason')::text, now()
FROM unnest(sqlc.arg('town_geoids')::text[]) AS g
ON CONFLICT (town_geoid) DO UPDATE SET
  source_changed_at = now(),
  source_change_reason = EXCLUDED.source_change_reason,
  updated_at = now();

-- name: RequestAuthorityResearchAgain :one
INSERT INTO authority_research_state (town_geoid, research_requested_at, updated_at)
VALUES ($1, now(), now())
ON CONFLICT (town_geoid) DO UPDATE SET
  research_requested_at = now(),
  updated_at = now()
RETURNING *;

-- name: ClearAuthorityResearchState :exec
UPDATE authority_research_state
SET source_changed_at = NULL,
    source_change_reason = NULL,
    research_requested_at = NULL,
    updated_at = now()
WHERE town_geoid = $1;

-- name: GetAuthorityResearchState :one
SELECT * FROM authority_research_state WHERE town_geoid = $1;

-- name: GetAuthorityTownByGeoid :one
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
WHERE t.geoid = $1;

-- name: GetAuthorityTenantByTownGeoid :one
SELECT id, slug, name FROM tenants WHERE town_geoid = $1;

-- name: CountProposedFieldsForTown :one
SELECT COUNT(DISTINCT field_key)::int AS count
FROM (
  SELECT f.field_key
  FROM authority_facts f
  JOIN authority_fields fld ON fld.key = f.field_key
  WHERE f.town_geoid = $1 AND f.state = 'proposed' AND fld.state = 'proposed'
  UNION ALL
  SELECT pf_elem->>'key' AS field_key
  FROM authority_research_submissions s,
       jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'proposedFields') = 'array' THEN s.payload->'proposedFields' ELSE '[]'::jsonb END) AS pf_elem
  JOIN authority_fields fld ON fld.key = pf_elem->>'key'
  WHERE s.town_geoid = $1 AND s.fields_proposed > 0 AND fld.state = 'proposed'
) sub;

-- name: GetResearchSettings :one
SELECT
  rs.id,
  rs.auto_approve_enabled,
  rs.auto_approve_threshold::double precision AS auto_approve_threshold,
  rs.updated_at,
  rs.updated_by_identity_id,
  ie.email AS updated_by_email
FROM research_settings rs
LEFT JOIN identities i ON i.id = rs.updated_by_identity_id
LEFT JOIN identity_emails ie ON ie.identity_id = i.id AND ie.is_primary
WHERE rs.id = 1;

-- name: UpsertResearchSettings :one
INSERT INTO research_settings (id, auto_approve_enabled, auto_approve_threshold, updated_at, updated_by_identity_id)
VALUES (1, $1, $2::double precision::numeric(4,3), now(), sqlc.narg('updated_by_identity_id'))
ON CONFLICT (id) DO UPDATE SET
  auto_approve_enabled = EXCLUDED.auto_approve_enabled,
  auto_approve_threshold = EXCLUDED.auto_approve_threshold,
  updated_at = now(),
  updated_by_identity_id = EXCLUDED.updated_by_identity_id
RETURNING id, auto_approve_enabled, auto_approve_threshold::double precision AS auto_approve_threshold,
          updated_at, updated_by_identity_id;

-- name: ListAuthorityAuditLog :many
SELECT id, actor_admin_id, actor_email, action, tenant_id, detail, created_at
FROM platform_audit_log
WHERE (sqlc.narg('tenant_id')::uuid IS NOT NULL AND tenant_id = sqlc.narg('tenant_id')::uuid)
   OR (sqlc.narg('town_geoid')::text IS NOT NULL AND detail->>'townGeoid' = sqlc.narg('town_geoid')::text)
   OR (sqlc.narg('slug')::text IS NOT NULL AND detail->>'slug' = sqlc.narg('slug')::text)
ORDER BY created_at DESC, id DESC
LIMIT 100;

-- ---------- Console compare (#428) ----------

-- name: ListComparableAuthorityFields :many
SELECT * FROM authority_fields
WHERE state = 'approved' AND comparable = true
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

-- name: ListAuthorityTownsForCompare :many
SELECT
  t.geoid,
  t.name,
  t.state,
  t.suggested_slug,
  t.hidden,
  m.id AS authority_id,
  m.slug AS authority_slug,
  m.name AS authority_name
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
WHERE (sqlc.narg('town_state')::text IS NULL OR t.state = sqlc.narg('town_state')::text)
  AND (sqlc.arg('include_hidden')::boolean OR NOT t.hidden)
ORDER BY t.name ASC, t.state ASC, t.geoid ASC;

-- name: ListApprovedAuthorityFactsForCompare :many
SELECT f.*
FROM authority_facts f
JOIN towns t ON t.geoid = f.town_geoid
WHERE f.field_key = $1
  AND f.state = 'approved'
  AND (sqlc.narg('town_state')::text IS NULL OR t.state = sqlc.narg('town_state')::text)
  AND (sqlc.arg('include_hidden')::boolean OR NOT t.hidden)
ORDER BY f.town_geoid ASC, f.display_order ASC, f.created_at ASC, f.id ASC;

-- ---------- Public town sheet facts (#429) ----------

-- name: GetPublicTownForFacts :one
SELECT
  t.geoid,
  t.name,
  t.state,
  t.hidden,
  (m.id IS NOT NULL)::boolean AS is_customer,
  COALESCE((m.features->>'townSheet')::boolean, true)::boolean AS town_sheet_enabled
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
WHERE t.geoid = $1;

-- name: ListPublicAuthorityFactsByTown :many
SELECT
  f.id,
  f.field_key,
  f.value,
  f.qualifiers,
  f.display_order,
  f.source_url,
  f.last_confirmed_at,
  fld.label AS field_label,
  fld.group_key,
  fld.value_type,
  fld.unit,
  fld.sort_order AS field_sort_order
FROM authority_facts f
JOIN authority_fields fld ON fld.key = f.field_key
WHERE f.town_geoid = $1
  AND f.state = 'approved'
  AND fld.is_public = true
  AND fld.state = 'approved'
ORDER BY
  CASE fld.group_key
    WHEN 'moorings' THEN 0
    WHEN 'slips' THEN 1
    WHEN 'transient' THEN 2
    WHEN 'launch_ramp' THEN 3
    WHEN 'office' THEN 4
    WHEN 'links' THEN 5
    ELSE 6
  END,
  f.display_order ASC,
  fld.sort_order ASC,
  f.created_at ASC,
  f.id ASC;
