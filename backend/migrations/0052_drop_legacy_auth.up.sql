-- 0052_drop_legacy_auth.up.sql
-- Drop the pre-unified-identity auth storage, now fully dead: the credential, super-admin
-- capability, and claim/reset/verify tokens all live on identities + identity_auth_tokens, and
-- the platform audit actor FK was repointed to identities in 0050. Nothing in the app references
-- platform_admins / platform_auth_tokens / the tenant-scoped auth_tokens anymore.
-- (users keeps its now-dead credential columns for now — they are dropped in a later migration
-- alongside the Phase-C admin-read repoint to identities.)
DROP TABLE IF EXISTS platform_auth_tokens; -- FK → platform_admins, drop first
DROP TABLE IF EXISTS auth_tokens;          -- tenant-scoped, RLS-forced
DROP TABLE IF EXISTS platform_admins;
