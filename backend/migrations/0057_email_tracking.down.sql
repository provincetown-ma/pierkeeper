-- 0057 down: drop the email-tracking resolver + tables (events FK-cascades, but drop explicitly).
DROP FUNCTION IF EXISTS email_message_for_provider(text);
DROP TABLE IF EXISTS email_events;
DROP TABLE IF EXISTS email_messages;
