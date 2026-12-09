-- Separate physical mooring state from permit tenure and add hybrid mooring field columns (#159).
ALTER TABLE moorings
  ADD COLUMN physical_state text NOT NULL DEFAULT 'unknown'
    CHECK (physical_state IN ('unknown', 'planned', 'set_in_service', 'out_of_water', 'damaged', 'derelict', 'removed')),
  ADD COLUMN use_class text,
  ADD COLUMN season text,
  ADD COLUMN rated_capacity_ft numeric(6,2)
    CHECK (rated_capacity_ft IS NULL OR rated_capacity_ft >= 0),
  ADD COLUMN transient_use boolean,
  ADD COLUMN field_values jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(field_values) = 'object');

-- Preserve uncertain legacy statuses as 'unknown' rather than inventing installed tackle.
-- Only explicitly physical legacy statuses ('derelict', 'removed') map to physical_state.
UPDATE moorings
SET physical_state = status
WHERE status IN ('derelict', 'removed');
