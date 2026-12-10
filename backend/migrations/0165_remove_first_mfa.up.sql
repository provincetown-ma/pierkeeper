-- 0165: Remove the first multi-factor build (#631).
-- A security audit found defects in it. Two-factor sign-in is rebuilt from new tables
-- (docs/superpowers/specs/2026-12-10-two-factor-design.md). Migration 0152 stays in the
-- history because it ran on staging. Every MFA setting and secret it stored is deleted here.

DELETE FROM identity_auth_tokens WHERE kind = 'mfa_reset';

ALTER TABLE identity_auth_tokens
    DROP CONSTRAINT identity_auth_tokens_kind_check,
    ADD CONSTRAINT identity_auth_tokens_kind_check
        CHECK (kind IN ('set_password', 'email_verification'));

DROP TABLE identity_mfa_challenges;

ALTER TABLE identities
    DROP CONSTRAINT identities_mfa_method_check,
    DROP COLUMN mfa_reset_scheduled_at,
    DROP COLUMN mfa_enabled_at,
    DROP COLUMN mfa_totp_secret_enc,
    DROP COLUMN mfa_method;
