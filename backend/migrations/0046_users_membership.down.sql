-- 0046_users_membership.down.sql
ALTER TABLE users DROP COLUMN IF EXISTS identity_id;
