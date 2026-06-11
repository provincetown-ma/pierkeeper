-- Rewrite any orphaned awaiting_applicant rows back to under_review BEFORE narrowing the
-- CHECK (mirrors 0026's down precedent), then restore the narrower constraint and drop the
-- messages table.
UPDATE permit_applications       SET status      = 'under_review' WHERE status      = 'awaiting_applicant';
UPDATE permit_application_events SET to_status   = 'under_review' WHERE to_status   = 'awaiting_applicant';
UPDATE permit_application_events SET from_status = 'under_review' WHERE from_status = 'awaiting_applicant';
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_status_check;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','granted','rejected','withdrawn','proposed','waitlisted','offered'));
DROP TABLE application_messages;
