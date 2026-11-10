-- Restore NOT NULL on both email columns and drop identities.phone.
-- Refuse while a phone-only account exists. The down step never invents an email.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM identities WHERE email IS NULL) THEN
        RAISE EXCEPTION 'cannot migrate down: identities without an email exist; remove or give them an email first';
    END IF;
    IF EXISTS (SELECT 1 FROM users WHERE email IS NULL) THEN
        RAISE EXCEPTION 'cannot migrate down: users without an email exist; remove them first';
    END IF;
END $$;
DROP INDEX IF EXISTS idx_identities_phone;
ALTER TABLE identities DROP CONSTRAINT IF EXISTS identities_contact_check;
ALTER TABLE identities DROP CONSTRAINT IF EXISTS identities_phone_check;
ALTER TABLE identities DROP COLUMN phone;
ALTER TABLE identities ALTER COLUMN email SET NOT NULL;
ALTER TABLE users ALTER COLUMN email SET NOT NULL;
