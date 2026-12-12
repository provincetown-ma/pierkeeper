-- 0166: Two-factor sign-in (#632). Design: docs/superpowers/specs/2026-12-10-two-factor-design.md.
-- Every table is global, like identities: a factor belongs to a person, not to a town.

-- One row for each second factor of a person. A person can have many.
CREATE TABLE identity_factors (
    id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id     uuid        NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    kind            text        NOT NULL CHECK (kind IN ('passkey', 'totp', 'email')),
    label           text        NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
    created_at      timestamptz NOT NULL DEFAULT now(),
    last_used_at    timestamptz,
    -- Authenticator app: the secret, encrypted with AES-256-GCM, and the last accepted
    -- 30-second step, so a code is never accepted twice.
    secret_enc      bytea,
    key_version     smallint,
    last_step       bigint,
    -- Passkey (#633).
    credential_id   bytea,
    public_key      bytea,
    sign_count      bigint,
    transports      text[],
    aaguid          bytea,
    backup_eligible boolean,
    backup_state    boolean,
    CONSTRAINT identity_factors_totp_fields CHECK (
        kind <> 'totp' OR (secret_enc IS NOT NULL AND key_version IS NOT NULL)),
    CONSTRAINT identity_factors_passkey_fields CHECK (
        kind <> 'passkey' OR (credential_id IS NOT NULL AND public_key IS NOT NULL AND sign_count IS NOT NULL))
);
CREATE INDEX identity_factors_identity_idx ON identity_factors (identity_id);
CREATE UNIQUE INDEX identity_factors_credential_key ON identity_factors (credential_id) WHERE credential_id IS NOT NULL;
-- A person has at most one email factor: it always goes to the primary email.
CREATE UNIQUE INDEX identity_factors_one_email ON identity_factors (identity_id) WHERE kind = 'email';

-- Ten one-time recovery codes for each person, stored as SHA-256 hashes.
CREATE TABLE identity_recovery_codes (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id uuid        NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    code_hash   text        NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (identity_id, code_hash)
);

-- Email codes for sign-in and for email factor setup. Only the newest unused code works.
CREATE TABLE identity_email_codes (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id uuid        NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    code_hash   text        NOT NULL,
    expires_at  timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_email_codes_identity_idx ON identity_email_codes (identity_id, created_at DESC);

-- Failed two-factor checks of a person, across all sessions. Five failures lock for 15 minutes.
CREATE TABLE identity_factor_attempts (
    identity_id  uuid        PRIMARY KEY REFERENCES identities(id) ON DELETE CASCADE,
    failures     integer     NOT NULL DEFAULT 0 CHECK (failures >= 0),
    locked_until timestamptz
);
