-- 0163: Pending email-change verification tokens (#34).
CREATE TABLE email_change_tokens (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id uuid        NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    new_email   text        NOT NULL CHECK (new_email = lower(trim(new_email)) AND length(new_email) > 0),
    token_hash  text        NOT NULL UNIQUE,
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_email_change_tokens_identity
    ON email_change_tokens (identity_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON email_change_tokens TO harbor_app;
