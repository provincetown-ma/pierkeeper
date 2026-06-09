-- 0034_swing_circle.up.sql
-- Swing-circle placement: a per-harbor rode/chain allowance feeds the swing radius
-- (R = LOA_m + allowance_m), the apply flow links the chosen vessel, and existing
-- assigned moorings are backfilled to accurate per-boat radii.

ALTER TABLE harbor_settings
  ADD COLUMN mooring_swing_allowance_m double precision NOT NULL DEFAULT 5;

ALTER TABLE permit_applications
  ADD COLUMN vessel_id uuid REFERENCES vessels(id) ON DELETE SET NULL;

-- Backfill: assigned moorings missing a radius but carrying a snapshotted LOA get a
-- computed radius (LOA_m + their tenant's allowance), so the field shows accurate
-- circles immediately. Null-LOA moorings stay null (render at the tenant default).
-- Idempotent: re-running only touches still-null radii. Per-tenant DO block mirrors 0033.
DO $swing$
DECLARE
    t          record;
    allowance  double precision;
BEGIN
    FOR t IN SELECT id FROM tenants LOOP
        SELECT COALESCE(MAX(mooring_swing_allowance_m), 5)
          INTO allowance
          FROM harbor_settings WHERE tenant_id = t.id;
        UPDATE moorings
           SET reserved_radius_m = vessel_loa_ft * 0.3048 + allowance
         WHERE tenant_id = t.id
           AND status = 'assigned'
           AND reserved_radius_m IS NULL
           AND vessel_loa_ft IS NOT NULL;
    END LOOP;
END
$swing$;
