-- Waterfront structures (piers, finger piers, floating docks, wave attenuators,
-- barges, buildings) drawn in 3D on the harbor map.
CREATE TABLE waterfront_structures (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name             text NOT NULL CHECK (char_length(trim(name)) > 0),
    structure_group  text NOT NULL DEFAULT '',
    kind             text NOT NULL CHECK (kind IN ('pier_deck', 'finger_pier', 'floating_dock', 'wave_attenuator', 'building', 'other')),
    geom             geometry(Geometry, 4326) NOT NULL CHECK (GeometryType(geom) IN ('POLYGON', 'MULTIPOLYGON')),
    base_elevation_m double precision NOT NULL DEFAULT 0,
    top_elevation_m  double precision NOT NULL,
    color            text NOT NULL DEFAULT '',
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    CHECK (top_elevation_m > base_elevation_m)
);

CREATE INDEX idx_waterfront_structures_geom   ON waterfront_structures USING GIST (geom);
CREATE INDEX idx_waterfront_structures_tenant ON waterfront_structures (tenant_id);
CREATE INDEX idx_waterfront_structures_group  ON waterfront_structures (tenant_id, structure_group) WHERE structure_group <> '';

ALTER TABLE waterfront_structures ENABLE ROW LEVEL SECURITY;
ALTER TABLE waterfront_structures FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON waterfront_structures
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
