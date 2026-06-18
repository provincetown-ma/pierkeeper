-- 0049_identity_tokens.down.sql — drop both non-RLS token tables (shape-reversible).
DROP TABLE IF EXISTS identity_auth_tokens;
DROP TABLE IF EXISTS auth_handoff_tokens;
