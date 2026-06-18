-- 0046_users_membership.up.sql
-- users becomes a per-municipality MEMBERSHIP that links to a global identity.
-- Additive here: add identity_id (NULLABLE) + backfill. The credential/profile columns
-- (password_hash, email_verified_at, display_name, profile_values) are DROPPED in 0050
-- (lands with the auth rework so the app keeps compiling). email stays, denormalized.
--
-- identity_id is kept NULLABLE here on purpose. The existing gen queries
-- (CreateUserAccount / GetOrCreateUser) INSERT into users WITHOUT identity_id, so a
-- NOT NULL constraint would break user creation at runtime across the e2e suite during
-- this additive phase. The NOT NULL + UNIQUE(tenant_id, identity_id) enforcement is
-- deferred to migration 0050 (with the auth rework), once CreateUser supplies identity_id.
-- Keeping it nullable here means existing INSERTs keep working and the full suite stays green.
ALTER TABLE users ADD COLUMN identity_id uuid REFERENCES identities(id);

UPDATE users u SET identity_id = i.id
FROM identities i WHERE i.email = lower(u.email);
