-- 0155: Normalize account emails into identity_emails (primary + verified aliases),
-- drop identities.email and identities.email_verified_at, and add account merge support (#55).

CREATE TABLE identity_emails (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id uuid        NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    email       text        NOT NULL CHECK (email = lower(trim(email)) AND length(email) > 0),
    is_primary  boolean     NOT NULL DEFAULT false,
    verified_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT identity_emails_alias_verified_check CHECK (is_primary OR verified_at IS NOT NULL)
);

CREATE UNIQUE INDEX idx_identity_emails_email ON identity_emails (email);
CREATE INDEX idx_identity_emails_identity ON identity_emails (identity_id);
CREATE UNIQUE INDEX idx_identity_emails_primary ON identity_emails (identity_id) WHERE is_primary;

-- Backfill existing identities.email / email_verified_at before dropping the columns.
INSERT INTO identity_emails (identity_id, email, is_primary, verified_at, created_at)
SELECT id, lower(trim(email)), true, email_verified_at, created_at
FROM identities
WHERE email IS NOT NULL AND length(trim(email)) > 0;

-- Drop legacy email constraints and columns from identities.
ALTER TABLE identities
    DROP CONSTRAINT IF EXISTS identities_contact_check,
    DROP CONSTRAINT IF EXISTS identities_email_key,
    DROP COLUMN email,
    DROP COLUMN email_verified_at;

-- Account merge verification challenges (step 1 OTP -> step 2 verified mergeToken -> step 3 execute).
CREATE TABLE identity_merge_challenges (
    id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    primary_identity_id   uuid        NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    secondary_identity_id uuid        REFERENCES identities(id) ON DELETE CASCADE,
    channel               text        NOT NULL CHECK (channel IN ('email', 'sms')),
    destination           text        NOT NULL,
    code_hash             text        NOT NULL,
    challenge_token_hash  text        NOT NULL UNIQUE,
    merge_token_hash      text        UNIQUE,
    attempts              integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at            timestamptz NOT NULL,
    verified_at           timestamptz,
    executed_at           timestamptz,
    created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_identity_merge_challenges_primary
    ON identity_merge_challenges (primary_identity_id, created_at DESC);

-- Cross-tenant lookup of ALL town records (active or deactivated) for an identity during merge.
-- Mirrors identity_memberships() (0111) and identity_in_other_towns() (0114): users is FORCE RLS.
CREATE FUNCTION identity_town_records(p_identity_id uuid)
RETURNS TABLE (
    user_id             uuid,
    tenant_id           uuid,
    slug                text,
    name                text,
    role                text,
    status              text,
    permissions         text[],
    account_allowed     boolean,
    account_limit_cents integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT u.id, u.tenant_id, t.slug, t.name, u.role, u.status, u.permissions,
           u.account_allowed, u.account_limit_cents
    FROM users u
    JOIN tenants t ON t.id = u.tenant_id
    WHERE u.identity_id = p_identity_id
    ORDER BY t.name, u.created_at;
$$;

REVOKE ALL ON FUNCTION identity_town_records(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_town_records(uuid) TO harbor_app;

-- Make payments_tenant_checkout_holder_key DEFERRABLE so updating both invoices.holder_user_id
-- and payments.holder_user_id in the same merge transaction succeeds regardless of statement order.
ALTER TABLE payments
    DROP CONSTRAINT payments_tenant_checkout_holder_key,
    ADD CONSTRAINT payments_tenant_checkout_holder_key
        FOREIGN KEY (tenant_id, checkout_invoice_id, holder_user_id)
        REFERENCES invoices(tenant_id, id, holder_user_id)
        DEFERRABLE INITIALLY IMMEDIATE;
