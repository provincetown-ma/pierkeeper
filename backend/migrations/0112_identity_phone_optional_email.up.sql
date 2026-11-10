-- An account may have a phone number and no email (issue #15).
-- identities.email stays UNIQUE: Postgres allows many NULLs. The app stores NULL, never ''.
-- identities.phone holds an E.164 number. It is NOT unique: a household can share one phone.
ALTER TABLE identities ALTER COLUMN email DROP NOT NULL;
ALTER TABLE identities ADD COLUMN phone text;
ALTER TABLE identities ADD CONSTRAINT identities_phone_check
    CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE identities ADD CONSTRAINT identities_contact_check
    CHECK (email IS NOT NULL OR phone IS NOT NULL);
CREATE INDEX idx_identities_phone ON identities (phone) WHERE phone IS NOT NULL;
-- users.email is a dead copy of identities.email. A phone-only person has none.
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
