-- Spatial queries. Geometry NEVER crosses the sqlc boundary as a Go type:
-- reads use ST_AsGeoJSON(geom)::text, writes use ST_GeomFromGeoJSON(sqlc.arg(...)).
-- All run inside WithTenantTx, so RLS scopes them to the current tenant.

-- name: GetHarborSettings :one
SELECT default_reserved_radius_m, ownership_visibility, center_lng, center_lat, default_zoom, mooring_swing_allowance_m, depth_safety_margin_m
FROM harbor_settings WHERE tenant_id = $1;

-- name: UpsertHarborSettings :exec
INSERT INTO harbor_settings (tenant_id, default_reserved_radius_m, ownership_visibility, center_lng, center_lat, default_zoom, mooring_swing_allowance_m, depth_safety_margin_m, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, sqlc.arg(mooring_swing_allowance_m), sqlc.arg(depth_safety_margin_m), now())
ON CONFLICT (tenant_id) DO UPDATE SET
  default_reserved_radius_m = EXCLUDED.default_reserved_radius_m,
  ownership_visibility      = EXCLUDED.ownership_visibility,
  center_lng = EXCLUDED.center_lng, center_lat = EXCLUDED.center_lat,
  default_zoom = EXCLUDED.default_zoom,
  mooring_swing_allowance_m = EXCLUDED.mooring_swing_allowance_m,
  depth_safety_margin_m = EXCLUDED.depth_safety_margin_m, updated_at = now();

-- name: ListHarbors :many
SELECT id, name, ST_AsGeoJSON(geom)::text AS geom_json FROM harbors ORDER BY created_at;

-- name: CreateHarbor :one
INSERT INTO harbors (tenant_id, name, geom)
VALUES ($1, $2, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326)))
RETURNING id, name, ST_AsGeoJSON(geom)::text AS geom_json;

-- name: UpdateHarbor :exec
UPDATE harbors SET
  name = COALESCE(sqlc.narg(name), name),
  geom = CASE WHEN sqlc.narg(geom)::text IS NULL THEN geom
              ELSE ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(geom)), 4326)) END
WHERE id = $1;

-- name: DeleteHarbor :exec
DELETE FROM harbors WHERE id = $1;

-- name: GetApprovedWatersGeoJSON :one
SELECT COALESCE(ST_AsGeoJSON(
  CASE WHEN (SELECT count(*) FROM restricted_areas) = 0
       THEN (SELECT ST_Union(geom) FROM harbors)
       ELSE ST_Difference((SELECT ST_Union(geom) FROM harbors), (SELECT ST_Union(geom) FROM restricted_areas))
  END)::text, '')::text AS geom_json;

-- name: ListRestrictedAreas :many
SELECT id, name, ST_AsGeoJSON(geom)::text AS geom_json FROM restricted_areas ORDER BY created_at;

-- name: CreateRestrictedArea :one
INSERT INTO restricted_areas (tenant_id, name, geom)
VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326))
RETURNING id, name, ST_AsGeoJSON(geom)::text AS geom_json;

-- name: UpdateRestrictedArea :exec
UPDATE restricted_areas SET
  name = COALESCE(sqlc.narg(name), name),
  geom = COALESCE(ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(geom)::text), 4326), geom)
WHERE id = $1;

-- name: DeleteRestrictedArea :exec
DELETE FROM restricted_areas WHERE id = $1;

-- name: ListMooringFields :many
SELECT id, name, ST_AsGeoJSON(geom)::text AS geom_json FROM mooring_fields ORDER BY created_at;

-- name: CreateMooringField :one
INSERT INTO mooring_fields (tenant_id, name, geom)
VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326))
RETURNING id, name, ST_AsGeoJSON(geom)::text AS geom_json;

-- name: UpdateMooringField :exec
UPDATE mooring_fields SET
  name = COALESCE(sqlc.narg(name), name),
  geom = COALESCE(ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(geom)::text), 4326), geom)
WHERE id = $1;

-- name: DeleteMooringField :exec
DELETE FROM mooring_fields WHERE id = $1;

-- name: ListMoorings :many
SELECT m.id, ST_AsGeoJSON(m.geom)::text AS geom_json, m.reserved_radius_m, m.status,
       m.owner_user_id, m.label, m.permit_number, m.holder_name,
       m.vessel_name, m.vessel_type, m.vessel_loa_ft,
       u.display_name AS owner_name, u.email AS owner_email
FROM moorings m LEFT JOIN users u ON u.id = m.owner_user_id
ORDER BY m.created_at;

-- name: CreateMooring :one
INSERT INTO moorings (tenant_id, geom, reserved_radius_m, status, owner_user_id, label)
VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326), $2, $3, $4, $5)
RETURNING id, ST_AsGeoJSON(geom)::text AS geom_json, reserved_radius_m, status, owner_user_id, label;

-- name: UpdateMooring :exec
UPDATE moorings SET
  geom              = COALESCE(ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(geom)::text), 4326), geom),
  reserved_radius_m = COALESCE(sqlc.narg(reserved_radius_m), reserved_radius_m),
  status            = COALESCE(sqlc.narg(status), status),
  owner_user_id     = COALESCE(sqlc.narg(owner_user_id), owner_user_id),
  label             = COALESCE(sqlc.narg(label), label)
WHERE id = $1;

-- name: DeleteMooring :exec
DELETE FROM moorings WHERE id = $1;

-- name: CountMoorings :one
SELECT COUNT(*) FROM moorings;

-- name: ValidateMooringPoint :one
-- Authoritative placement check. The MOORING FIELD is the placement gate: a point is
-- placeable iff inside some field, the block (and, when sized, its swing circle) clears
-- every restricted area, the candidate's swing circle doesn't overlap any existing
-- mooring's circle, and the swing circle isn't too shallow for the candidate's draft.
-- candidate_radius is the applicant's swing radius in meters (0 = the legacy point-only
-- check; passing 0 is bit-identical to the pre-swing-circle behavior — the restricted
-- check keeps the planar ST_Intersects gate and only OR-s the geography circle term when
-- radius>0). candidate_draft_m is the candidate vessel's draft in meters (0 = no draft
-- check). RLS scopes all tables to the tenant.
--
-- DEPTH (safety-critical): the raster stores NAVD88 elevations (negative-down).
-- Conservative low-water depth = low_water_offset_m − elevation. The boat sweeps a swing
-- circle of radius candidate_radius; the SHALLOWEST water it sweeps = the MAX elevation
-- over the circle, so min_depth_m = low_water_offset_m − max_elevation_over_circle and
-- too_shallow := (candidate_draft_m + depth_safety_margin_m) > min_depth_m. INVARIANT: at
-- candidate_radius=0 OR no survey, the `shallow` CTE yields no rows ⇒ max_elev NULL ⇒
-- too_shallow=false + min_depth_m=NULL with NO raster work, so existing draft-0 callers are
-- bit-identical and the other 3 booleans are unchanged.
WITH p AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(point)), 4326) AS geom),
     s AS (SELECT COALESCE(MAX(default_reserved_radius_m), 15) AS def,
                  COALESCE(MAX(depth_safety_margin_m), 0.5) AS def_margin FROM harbor_settings),
     sv AS (SELECT id, source_srid, low_water_offset_m FROM depth_surveys LIMIT 1),
     shallow AS (
       SELECT (ST_SummaryStats(ST_Union(ST_Clip(t.rast,
                 ST_Buffer(ST_Transform(p.geom, (SELECT source_srid FROM sv)), sqlc.arg(candidate_radius)::float8))))).max AS max_elev
       FROM depth_raster_tiles t, p
       WHERE EXISTS (SELECT 1 FROM sv)
         AND sqlc.arg(candidate_radius)::float8 > 0
         AND t.survey_id = (SELECT id FROM sv)
         AND ST_Intersects(t.rast, ST_Buffer(ST_Transform(p.geom, (SELECT source_srid FROM sv)), sqlc.arg(candidate_radius)::float8))
     ),
     depth AS (
       SELECT (sv.low_water_offset_m - shallow.max_elev)::float8 AS min_depth_m
       FROM sv, shallow WHERE shallow.max_elev IS NOT NULL
     )
SELECT
  COALESCE((SELECT bool_or(ST_Covers(f.geom, p.geom)) FROM mooring_fields f, p), false)::boolean AS in_mooring_field,
  COALESCE((SELECT bool_or(
      ST_Intersects(r.geom, p.geom)
      OR (sqlc.arg(candidate_radius)::float8 > 0
          AND ST_DWithin(r.geom::geography, p.geom::geography, sqlc.arg(candidate_radius)::float8))
    ) FROM restricted_areas r, p), false)::boolean AS in_restricted,
  COALESCE((SELECT bool_or(ST_DWithin(m.geom::geography, p.geom::geography,
            sqlc.arg(candidate_radius)::float8 + COALESCE(m.reserved_radius_m, (SELECT def FROM s))))
            FROM moorings m, p), false)::boolean AS too_close,
  CASE WHEN sqlc.arg(candidate_draft_m)::float8 > 0 AND depth.min_depth_m IS NOT NULL
      THEN ((SELECT def_margin FROM s) + sqlc.arg(candidate_draft_m)::float8) > depth.min_depth_m
      ELSE false END::boolean AS too_shallow,
  depth.min_depth_m AS min_depth_m
FROM (SELECT 1) AS _one
LEFT JOIN depth ON true;

-- name: FieldContainingPoint :one
-- The mooring field that contains the point (oldest wins on overlap), or no row when the
-- point is outside every field. Run together with ValidateMooringPoint so Submit/grant can
-- store the resolved field id on the application. RLS scopes mooring_fields to the tenant.
SELECT id FROM mooring_fields
WHERE ST_Covers(geom, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(point)), 4326))
ORDER BY created_at LIMIT 1;

-- name: ListTenantUsersForPicker :many
SELECT id, email, display_name FROM users WHERE status = 'active' ORDER BY email;

-- ---------- depth surveys (in-DB GeoTIFF ingest via postgis_raster / GDAL) ----------
-- The raster never crosses the sqlc boundary as a Go type: uploaded GeoTIFF bytes go IN as
-- bytea, and only scalars/text come OUT (every returned column is explicitly cast). All
-- ST_FromGDALRaster work happens in the DB (GDAL lives in the DB, not the Go server).

-- name: SetDepthIngestTimeout :exec
SET LOCAL statement_timeout = '120s';

-- name: GdalRasterMeta :one
-- Metadata of the uploaded raster: SRID, dimensions, and (square) pixel size in CRS units.
SELECT ST_SRID(r)::int                          AS srid,
       ST_Width(r)::int                          AS width,
       ST_Height(r)::int                         AS height,
       abs((ST_MetaData(r)).scalex)::float8      AS pixel_size
FROM ST_FromGDALRaster(sqlc.arg(data)::bytea) r;

-- name: GdalRasterSummary :one
-- Min/max valid-pixel value (NAVD88 elevations, negative-down) of the uploaded raster.
SELECT (ss).min::float8 AS min_elev, (ss).max::float8 AS max_elev
FROM (SELECT ST_SummaryStats(r) ss FROM ST_FromGDALRaster(sqlc.arg(data)::bytea) r) t;

-- name: GdalRasterExtentGeoJSON :one
-- Extent of the uploaded raster as a 4326 GeoJSON polygon.
SELECT ST_AsGeoJSON(ST_Transform(ST_Envelope(r), 4326))::text AS geom_json
FROM ST_FromGDALRaster(sqlc.arg(data)::bytea) r;

-- name: DeleteDepthSurveysForTenant :exec
-- One active survey per tenant: drop any existing one (cascades depth_raster_tiles).
DELETE FROM depth_surveys WHERE tenant_id = $1;

-- name: InsertDepthSurvey :one
INSERT INTO depth_surveys (
  tenant_id, name, source_srid, vertical_datum, low_water_offset_m,
  pixel_size_m, min_depth_m, max_depth_m, extent
) VALUES (
  $1, $2, $3, $4, $5, $6, $7, $8,
  ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(extent)), 4326)
)
RETURNING id, created_at;

-- name: TileDepthSurvey :exec
-- Tile the uploaded raster into 128x128 chunks under the survey (all in the DB).
INSERT INTO depth_raster_tiles (tenant_id, survey_id, rast)
SELECT $1, $2, ST_Tile(ST_FromGDALRaster(sqlc.arg(data)::bytea), 128, 128);

-- name: GetDepthSurveyForTenant :one
SELECT id, name, source_srid, vertical_datum, low_water_offset_m,
       pixel_size_m, min_depth_m, max_depth_m,
       COALESCE(ST_AsGeoJSON(extent)::text, '')::text AS extent_json, created_at
FROM depth_surveys WHERE tenant_id = $1
ORDER BY created_at DESC LIMIT 1;

-- ---------- survey vector display layers (eelgrass / mooring blocks) ----------
-- Display-only GeoJSON imported from a GIS survey (NOT placement gates). A FeatureCollection
-- from a GIS export may carry a native CRS (e.g. EPSG:6348 UTM metres); ST_GeomFromGeoJSON sets
-- the SRID from the crs member, so the ingest reprojects to 4326 rather than RELABELING UTM
-- metres as degrees (which would dump features near 0,0). When no crs member is present,
-- ST_GeomFromGeoJSON defaults to 4326 (GeoJSON is WGS84 by spec); a raw geometry with no SRID
-- (srid 0) is labeled 4326 as-is.

-- name: InsertSurveyFeature :exec
INSERT INTO survey_vector_features (tenant_id, kind, geom, properties)
VALUES ($1, sqlc.arg(kind),
  CASE ST_SRID(ST_GeomFromGeoJSON(sqlc.arg(geom)))
    WHEN 0    THEN ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326)
    WHEN 4326 THEN ST_GeomFromGeoJSON(sqlc.arg(geom))
    ELSE           ST_Transform(ST_GeomFromGeoJSON(sqlc.arg(geom)), 4326)
  END,
  sqlc.arg(properties)::jsonb);

-- name: DeleteSurveyFeaturesByKind :exec
DELETE FROM survey_vector_features WHERE tenant_id = $1 AND kind = sqlc.arg(kind);

-- name: ListSurveyFeaturesByKind :many
SELECT id, ST_AsGeoJSON(geom)::text AS geom_json, properties
FROM survey_vector_features
WHERE kind = sqlc.arg(kind)
ORDER BY created_at;
