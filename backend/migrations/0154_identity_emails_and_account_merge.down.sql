-- Reverse 0154: restore non-deferrable FK, drop merge objects, restore identities.email & email_verified_at.
ALTER TABLE payments
    DROP CONSTRAINT payments_tenant_checkout_holder_key,
    ADD CONSTRAINT payments_tenant_checkout_holder_key
        FOREIGN KEY (tenant_id, checkout_invoice_id, holder_user_id)
        REFERENCES invoices(tenant_id, id, holder_user_id);

DROP FUNCTION IF EXISTS identity_town_records(uuid);
DROP TABLE IF EXISTS identity_merge_challenges;

ALTER TABLE identities
    ADD COLUMN email text,
    ADD COLUMN email_verified_at timestamptz;

-- Restore primary email (or first email if no primary) onto identities.
UPDATE identities i
SET email = sub.email,
    email_verified_at = sub.verified_at
FROM (
    SELECT DISTINCT ON (identity_id) identity_id, email, verified_at
    FROM identity_emails
    ORDER BY identity_id, is_primary DESC, created_at ASC
) sub
WHERE sub.identity_id = i.id;

-- Refuse down if any identity now lacks both email and phone (mirrors 0112 down guard).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM identities WHERE email IS NULL AND phone IS NULL) THEN
        RAISE EXCEPTION 'cannot reverse 0154 while identities without an email or phone exist';
    END IF;
END $$;

ALTER TABLE identities
    ADD CONSTRAINT identities_email_key UNIQUE (email),
    ADD CONSTRAINT identities_contact_check CHECK (email IS NOT NULL OR phone IS NOT NULL);

DROP TABLE IF EXISTS identity_emails;
