-- The New England towns (internal/towns): platform data, no row-level security. Run on the
-- plain pool (store.Queries) or in the import transaction. Geometry never crosses the sqlc
-- boundary as a Go type: writes take GeoJSON text, reads give GeoJSON text.

-- name: GetTownsImportHash :one
SELECT sha256 FROM towns_import WHERE id;

-- name: SetTownsImportHash :exec
INSERT INTO towns_import (id, sha256, town_count, imported_at)
VALUES (true, sqlc.arg(sha256), sqlc.arg(town_count), now())
ON CONFLICT (id) DO UPDATE SET
  sha256 = EXCLUDED.sha256, town_count = EXCLUDED.town_count, imported_at = now();

-- name: UpsertTowns :exec
-- Imports one batch of towns. All eight arrays contain one item per town in matching order.
-- sqlc cannot zip unnest() calls directly, so the subquery unnests all eight arrays together.
-- The upsert stores the supplied display geometry and coastal flag, and preserves website and hidden.
INSERT INTO towns (geoid, name, state, census_kind, suggested_slug, coastal, geom, display_geom)
SELECT u.geoid, u.name, u.state, u.census_kind, u.suggested_slug, u.coastal, g.geom, g.display_geom
FROM (
  SELECT unnest(sqlc.arg(geoids)::text[]) AS geoid,
         unnest(sqlc.arg(names)::text[]) AS name,
         unnest(sqlc.arg(states)::text[]) AS state,
         unnest(sqlc.arg(census_kinds)::text[]) AS census_kind,
         unnest(sqlc.arg(suggested_slugs)::text[]) AS suggested_slug,
         unnest(sqlc.arg(coastals)::boolean[]) AS coastal,
         unnest(sqlc.arg(geoms)::text[]) AS geom_json,
         unnest(sqlc.arg(display_geoms)::text[]) AS display_geom_json
) AS u
CROSS JOIN LATERAL (
  SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(u.geom_json), 4326)), 3)) AS geom,
         ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(u.display_geom_json), 4326)), 3)) AS display_geom
) AS g
ON CONFLICT (geoid) DO UPDATE SET
  name = EXCLUDED.name, state = EXCLUDED.state, census_kind = EXCLUDED.census_kind,
  suggested_slug = EXCLUDED.suggested_slug, coastal = EXCLUDED.coastal,
  geom = EXCLUDED.geom, display_geom = EXCLUDED.display_geom, updated_at = now();

-- name: TownsFeatureCollection :one
-- The body of GET /towns, built in one statement. json_strip_nulls drops website, slug,
-- municipality, color, and logoUrl when they are empty. 5 decimals is about 1 m.
-- Hidden unlinked towns stay off the public map; linked municipalities always stay visible.
SELECT json_build_object(
  'type', 'FeatureCollection',
  'features', COALESCE(json_agg(json_build_object(
    'type', 'Feature',
    'id', t.geoid,
    'geometry', ST_AsGeoJSON(t.display_geom, 5)::json,
    'properties', json_strip_nulls(json_build_object(
      'geoid', t.geoid, 'name', t.name, 'state', t.state, 'suggestedSlug', t.suggested_slug,
      'censusKind', NULLIF(t.census_kind, ''),
      'center', json_build_array(round(ST_X(ST_PointOnSurface(t.display_geom))::numeric, 4), round(ST_Y(ST_PointOnSurface(t.display_geom))::numeric, 4)),
      'website', t.website, 'slug', m.slug, 'municipality', m.name, 'color', m.primary_color,
      'logoUrl', CASE WHEN al.id IS NOT NULL THEN '/api/v1/towns/' || t.geoid || '/logo?v=' || left(al.sha256, 12) END,
      'permitsDisabled', CASE WHEN m.id IS NOT NULL AND NOT COALESCE((m.features->>'permits')::boolean, true) THEN true END,
      'townSheetDisabled', CASE WHEN m.id IS NOT NULL AND NOT COALESCE((m.features->>'townSheet')::boolean, true) THEN true END))
  ) ORDER BY t.geoid), '[]'::json)
)::text AS body
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
LEFT JOIN authority_logos al ON al.town_geoid = t.geoid AND al.state = 'approved'
WHERE NOT t.hidden OR m.id IS NOT NULL;

-- name: AdminTownsFeatureCollection :one
-- The body of GET /admin/towns/geojson for super users: includes hidden towns with hidden=true.
SELECT json_build_object(
  'type', 'FeatureCollection',
  'features', COALESCE(json_agg(json_build_object(
    'type', 'Feature',
    'id', t.geoid,
    'geometry', ST_AsGeoJSON(t.display_geom, 5)::json,
    'properties', json_strip_nulls(json_build_object(
      'geoid', t.geoid, 'name', t.name, 'state', t.state, 'suggestedSlug', t.suggested_slug,
      'censusKind', NULLIF(t.census_kind, ''),
      'center', json_build_array(round(ST_X(ST_PointOnSurface(t.display_geom))::numeric, 4), round(ST_Y(ST_PointOnSurface(t.display_geom))::numeric, 4)),
      'website', t.website, 'hidden', CASE WHEN t.hidden THEN true END,
      'slug', m.slug, 'municipality', m.name, 'color', m.primary_color,
      'logoUrl', CASE
        WHEN al.id IS NOT NULL AND (NOT t.hidden OR m.id IS NOT NULL) THEN '/api/v1/towns/' || t.geoid || '/logo?v=' || left(al.sha256, 12)
        WHEN al.id IS NOT NULL THEN '/api/v1/admin/authorities/' || t.suggested_slug || '/logos/' || al.id::text || '/file'
      END,
      'permitsDisabled', CASE WHEN m.id IS NOT NULL AND NOT COALESCE((m.features->>'permits')::boolean, true) THEN true END,
      'townSheetDisabled', CASE WHEN m.id IS NOT NULL AND NOT COALESCE((m.features->>'townSheet')::boolean, true) THEN true END))
  ) ORDER BY t.geoid), '[]'::json)
)::text AS body
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
LEFT JOIN authority_logos al ON al.town_geoid = t.geoid AND al.state = 'approved';

-- name: SearchTowns :many
-- The console's town search. pattern is the query with LIKE's \ % _ escaped.
SELECT t.geoid, t.name, t.state, t.suggested_slug, t.website, t.hidden, m.slug AS municipality_slug
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
WHERE (t.name || ' ' || t.state) ILIKE '%' || sqlc.arg(pattern)::text || '%'
ORDER BY t.name, t.state
LIMIT 20;

-- name: GetTown :one
SELECT t.geoid, t.name, t.state, t.suggested_slug, t.website, t.hidden, m.slug AS municipality_slug
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
WHERE t.geoid = $1;

-- name: GetTownWithBounds :one
SELECT
  t.geoid,
  t.name,
  t.state,
  t.suggested_slug,
  t.website,
  t.hidden,
  m.slug AS municipality_slug,
  ST_XMin(ST_Envelope(t.geom))::double precision AS min_lng,
  ST_YMin(ST_Envelope(t.geom))::double precision AS min_lat,
  ST_XMax(ST_Envelope(t.geom))::double precision AS max_lng,
  ST_YMax(ST_Envelope(t.geom))::double precision AS max_lat
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
WHERE t.geoid = $1;

-- name: ListAuthorityTowns :many
-- Every New England town with its Authority state, without geometry columns.
-- Active towns come first, then visible towns, then hidden towns.
SELECT
  t.geoid,
  t.name,
  t.state,
  t.suggested_slug,
  t.coastal,
  t.hidden,
  m.id AS authority_id,
  m.slug AS authority_slug,
  m.name AS authority_name,
  m.primary_color AS authority_primary_color,
  m.tier AS authority_tier,
  m.transaction_fee_cents AS authority_transaction_fee_cents,
  m.features AS authority_features,
  (COALESCE(pf.proposed_fact_count, 0) + COALESCE(pfd.proposed_field_count, 0))::int AS needs_review_count,
  (
    CASE
      WHEN COALESCE(pf.proposed_fact_count, 0) + COALESCE(pfd.proposed_field_count, 0) > 0 THEN 'needs_review'
      WHEN st.source_changed_at IS NOT NULL THEN 'source_changed'
      WHEN st.research_requested_at IS NOT NULL THEN 'queued'
      WHEN rs.last_researched_at IS NOT NULL THEN 'up_to_date'
      ELSE 'not_researched'
    END
  )::text AS research_status
FROM towns t
LEFT JOIN tenants m ON m.town_geoid = t.geoid
LEFT JOIN authority_research_state st ON st.town_geoid = t.geoid
LEFT JOIN (
  SELECT town_geoid, MAX(submitted_at)::timestamptz AS last_researched_at
  FROM authority_research_submissions
  GROUP BY town_geoid
) rs ON rs.town_geoid = t.geoid
LEFT JOIN (
  SELECT town_geoid, COUNT(*)::int AS proposed_fact_count
  FROM authority_facts
  WHERE state = 'proposed'
  GROUP BY town_geoid
) pf ON pf.town_geoid = t.geoid
LEFT JOIN (
  SELECT town_geoid, COUNT(DISTINCT field_key)::int AS proposed_field_count
  FROM (
    SELECT f.town_geoid, f.field_key
    FROM authority_facts f
    JOIN authority_fields fld ON fld.key = f.field_key
    WHERE f.state = 'proposed' AND fld.state = 'proposed'
    UNION ALL
    SELECT s.town_geoid, pf_elem->>'key' AS field_key
    FROM authority_research_submissions s,
         jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'proposedFields') = 'array' THEN s.payload->'proposedFields' ELSE '[]'::jsonb END) AS pf_elem
    JOIN authority_fields fld ON fld.key = pf_elem->>'key'
    WHERE s.fields_proposed > 0 AND fld.state = 'proposed'
  ) sub
  GROUP BY town_geoid
) pfd ON pfd.town_geoid = t.geoid
WHERE (sqlc.narg('research_status')::text IS NULL OR (
  CASE
    WHEN COALESCE(pf.proposed_fact_count, 0) + COALESCE(pfd.proposed_field_count, 0) > 0 THEN 'needs_review'
    WHEN st.source_changed_at IS NOT NULL THEN 'source_changed'
    WHEN st.research_requested_at IS NOT NULL THEN 'queued'
    WHEN rs.last_researched_at IS NOT NULL THEN 'up_to_date'
    ELSE 'not_researched'
  END
) = sqlc.narg('research_status')::text)
ORDER BY
  CASE WHEN m.id IS NOT NULL THEN 0 WHEN NOT t.hidden THEN 1 ELSE 2 END,
  t.name,
  t.state,
  t.geoid;

-- name: SetTenantTown :exec
UPDATE tenants SET town_geoid = sqlc.narg(town_geoid) WHERE id = $1;

-- name: SetTownWebsite :exec
-- harbor_app may update only website, hidden, and updated_at on towns (migrations 0109, 0125).
UPDATE towns SET website = sqlc.narg(website), updated_at = now() WHERE geoid = $1;

-- name: SetTownHidden :exec
UPDATE towns SET hidden = $2, updated_at = now() WHERE geoid = $1;
