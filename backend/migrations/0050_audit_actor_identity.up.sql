-- 0050_audit_actor_identity.up.sql
-- The platform audit actor is now the global identity (super-admin folded into identities with
-- is_platform_admin), so repoint platform_audit_log.actor_admin_id from platform_admins(id) to
-- identities(id). The 0045 collapse minted NEW identity ids (not the old platform_admins ids),
-- so any pre-existing audit rows can't be remapped automatically — null those actor refs before
-- re-adding the FK (the actor_email snapshot is retained, so the trail stays attributable).
ALTER TABLE platform_audit_log DROP CONSTRAINT IF EXISTS platform_audit_log_actor_admin_id_fkey;

UPDATE platform_audit_log SET actor_admin_id = NULL
  WHERE actor_admin_id IS NOT NULL
    AND actor_admin_id NOT IN (SELECT id FROM identities);

ALTER TABLE platform_audit_log
  ADD CONSTRAINT platform_audit_log_actor_admin_id_fkey
  FOREIGN KEY (actor_admin_id) REFERENCES identities(id) ON DELETE SET NULL;
