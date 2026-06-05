UPDATE permit_applications SET status = 'under_review' WHERE status IN ('waitlisted','offered');
UPDATE permit_application_events SET to_status   = 'under_review' WHERE to_status   IN ('waitlisted','offered');
UPDATE permit_application_events SET from_status = 'under_review' WHERE from_status IN ('waitlisted','offered');
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_status_check;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','granted','rejected','withdrawn','proposed'));
DROP INDEX IF EXISTS idx_permit_applications_waitlist;
ALTER TABLE permit_applications DROP COLUMN waitlisted_at;
ALTER TABLE permit_types DROP COLUMN waitlist_open;
