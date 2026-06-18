-- 0047_vessels_global.up.sql
-- ADDITIVE prep for global vessels: add the identity owner + denormalized type name/slug
-- (so any HM can later display the type without a cross-tenant catalog read), and backfill.
-- vessel_type_id is retained (origin type, for the owner's edit/smart-form schema rendering).
-- tenant_id/user_id/RLS are intentionally LEFT IN PLACE — dropped in migration 0052 (Phase C)
-- alongside the vessel code rework, so the additive phase keeps the full suite green.
ALTER TABLE vessels ADD COLUMN identity_id uuid REFERENCES identities(id);
ALTER TABLE vessels ADD COLUMN vessel_type_name text NOT NULL DEFAULT '';
ALTER TABLE vessels ADD COLUMN vessel_type_slug text NOT NULL DEFAULT '';

-- Backfill identity_id from the owning membership's identity (user_id still present).
UPDATE vessels v SET identity_id = u.identity_id
FROM users u WHERE u.id = v.user_id;

-- Backfill denormalized type name/slug from the (still tenant-scoped) catalog.
UPDATE vessels v SET vessel_type_name = vt.name, vessel_type_slug = vt.slug
FROM vessel_types vt WHERE vt.id = v.vessel_type_id;
