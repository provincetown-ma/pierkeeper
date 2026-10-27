DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM vessel_messages WHERE email_requested IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot remove recorded vessel message email choices';
    END IF;
END $$;
ALTER TABLE vessel_messages DROP COLUMN email_status, DROP COLUMN email_requested;
