-- Historical messages have no inferred delivery evidence.
ALTER TABLE vessel_messages
    ADD COLUMN email_requested boolean,
    ADD COLUMN email_status text CHECK (email_status IN ('pending', 'sent', 'failed', 'unavailable'));
ALTER TABLE vessel_messages ADD CONSTRAINT vessel_message_email_choice
    CHECK (email_status IS NULL OR email_requested IS TRUE);
