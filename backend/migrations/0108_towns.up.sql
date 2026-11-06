-- Every New England town, as platform data like tenants: no tenant_id, no row-level
-- security. internal/towns imports the rows from a committed Census file during /migrate.
-- The town map reads display_geom. The town-waters fence (piece 4) reads geom.
CREATE TABLE towns (
  geoid        text PRIMARY KEY CHECK (geoid ~ '^[0-9]{10}$'), -- the Census county-subdivision id
  name         text NOT NULL CHECK (name <> ''),
  state        text NOT NULL CHECK (state IN ('CT', 'RI', 'MA', 'NH', 'VT', 'ME')),
  geom         geometry(MultiPolygon, 4326) NOT NULL, -- the TIGER/Line polygon, water included
  display_geom geometry(MultiPolygon, 4326) NOT NULL, -- geom, simplified for the region map
  website      text,                                  -- set in the console; the import never changes it
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX towns_geom_gist ON towns USING gist (geom);
CREATE INDEX towns_display_geom_gist ON towns USING gist (display_geom);

-- One row: the SHA-256 of the data file that towns.Sync imported last. An unchanged file is
-- not imported again.
CREATE TABLE towns_import (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  sha256      text NOT NULL,
  town_count  integer NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now()
);

-- The server (harbor_app) reads the towns and sets a town's website. Only /migrate (the
-- owner) imports. Grant the two rights explicitly. The default privileges of 0005 grant every
-- right, so take the others back.
GRANT SELECT, UPDATE ON towns TO harbor_app;
REVOKE INSERT, DELETE ON towns FROM harbor_app;
REVOKE ALL ON towns_import FROM harbor_app;

-- A municipality points at its town; one town has at most one municipality. The column is
-- new and empty, so a plain foreign key validates at once (no NOT VALID, no DEFERRABLE).
ALTER TABLE tenants ADD COLUMN town_geoid text UNIQUE REFERENCES towns (geoid) ON DELETE SET NULL;
