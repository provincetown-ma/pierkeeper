-- 0054_users_finalize.down.sql — re-add the dead columns (nullable; data not restored — it lives
-- on identities now) and relax the membership constraints. Shape-reversible.
ALTER TABLE users ADD COLUMN password_hash     text;
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN display_name      text;
ALTER TABLE users ADD COLUMN profile_values    jsonb NOT NULL DEFAULT '{}';

-- Best-effort re-seed display_name/verification from the identity so the columns aren't empty.
UPDATE users u SET display_name = i.display_name, email_verified_at = i.email_verified_at,
                   profile_values = i.profile_values
  FROM identities i WHERE i.id = u.identity_id;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_tenant_identity_key;
ALTER TABLE users ALTER COLUMN identity_id DROP NOT NULL;
