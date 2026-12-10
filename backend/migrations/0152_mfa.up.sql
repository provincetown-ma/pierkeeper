-- 0152: Multi-factor authentication (#11).
-- Adds MFA enrollment columns on identities, short-lived OTP challenge storage,
-- and 'mfa_reset' token support on identity_auth_tokens.

ALTER TABLE identities
    ADD COLUMN mfa_method             text,
    ADD COLUMN mfa_totp_secret_enc    bytea,
    ADD COLUMN mfa_enabled_at         timestamptz,
    ADD COLUMN mfa_reset_scheduled_at timestamptz,
    ADD CONSTRAINT identities_mfa_method_check
        CHECK (mfa_method IS NULL OR mfa_method IN ('totp', 'email_otp', 'sms_otp'));

CREATE TABLE identity_mfa_challenges (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id uuid        NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    method      text        NOT NULL CHECK (method IN ('email_otp', 'sms_otp')),
    code_hash   text        NOT NULL,
    attempts    integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at  timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_identity_mfa_challenges_identity
    ON identity_mfa_challenges (identity_id, created_at DESC);

ALTER TABLE identity_auth_tokens
    DROP CONSTRAINT identity_auth_tokens_kind_check,
    ADD CONSTRAINT identity_auth_tokens_kind_check
        CHECK (kind IN ('set_password', 'email_verification', 'mfa_reset'));
