ALTER TABLE permit_applications
  ALTER COLUMN public_waitlist_details SET DEFAULT '{"suppressed":false,"redactedFields":[]}';

UPDATE permit_applications
SET public_waitlist_details = '{"suppressed":false,"redactedFields":[]}'::jsonb
WHERE public_waitlist_details = '{"suppressed":true,"redactedFields":[]}'::jsonb;
