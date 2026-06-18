-- 0048_insurance_global.up.sql
-- ADDITIVE prep for global insurance_policies: add the identity owner + backfill from the
-- owning membership. tenant_id/user_id/RLS are intentionally LEFT IN PLACE — dropped in
-- migration 0052 (Phase C) alongside the insurance code rework, so the additive phase keeps
-- the full suite green. No denormalized columns needed (insurance has no per-tenant catalog).
ALTER TABLE insurance_policies ADD COLUMN identity_id uuid REFERENCES identities(id);

UPDATE insurance_policies ip SET identity_id = u.identity_id
FROM users u WHERE u.id = ip.user_id;
