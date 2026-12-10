DELETE FROM identity_auth_tokens WHERE kind = 'mfa_reset';

ALTER TABLE identity_auth_tokens
    DROP CONSTRAINT identity_auth_tokens_kind_check,
    ADD CONSTRAINT identity_auth_tokens_kind_check
        CHECK (kind IN ('set_password', 'email_verification'));

DROP TABLE IF EXISTS identity_mfa_challenges;

ALTER TABLE identities
    DROP CONSTRAINT IF EXISTS identities_mfa_method_check,
    DROP COLUMN IF EXISTS mfa_reset_scheduled_at,
    DROP COLUMN IF EXISTS mfa_enabled_at,
    DROP COLUMN IF EXISTS mfa_totp_secret_enc,
    DROP COLUMN IF EXISTS mfa_method;
