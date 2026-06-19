-- 0054_users_finalize.up.sql
-- Finalize `users` as a pure per-municipality MEMBERSHIP now that the app reads the global
-- identity for the credential, verification, display_name, and profile. Enforce the membership
-- link (NOT NULL + one membership per identity per tenant) and drop the dead credential/profile
-- columns (folded into identities in 0045).
UPDATE users u SET identity_id = i.id
  FROM identities i WHERE u.identity_id IS NULL AND i.email = lower(u.email);

ALTER TABLE users ALTER COLUMN identity_id SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_tenant_identity_key UNIQUE (tenant_id, identity_id);

ALTER TABLE users DROP COLUMN password_hash;
ALTER TABLE users DROP COLUMN email_verified_at;
ALTER TABLE users DROP COLUMN display_name;
ALTER TABLE users DROP COLUMN profile_values;
