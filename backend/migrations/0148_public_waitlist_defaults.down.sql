ALTER TABLE permit_applications
  ALTER COLUMN public_waitlist_details SET DEFAULT '{"suppressed":true,"redactedFields":[]}';
