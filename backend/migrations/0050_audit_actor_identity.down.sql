-- 0050_audit_actor_identity.down.sql — repoint the audit actor FK back to platform_admins(id).
-- Null any actor refs that don't exist there (the identities collapse is not reversible).
ALTER TABLE platform_audit_log DROP CONSTRAINT IF EXISTS platform_audit_log_actor_admin_id_fkey;

UPDATE platform_audit_log SET actor_admin_id = NULL
  WHERE actor_admin_id IS NOT NULL
    AND actor_admin_id NOT IN (SELECT id FROM platform_admins);

ALTER TABLE platform_audit_log
  ADD CONSTRAINT platform_audit_log_actor_admin_id_fkey
  FOREIGN KEY (actor_admin_id) REFERENCES platform_admins(id) ON DELETE SET NULL;
