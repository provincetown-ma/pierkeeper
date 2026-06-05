-- Slice 2: per-type waitlist + offer cycle.
ALTER TABLE permit_types ADD COLUMN waitlist_open boolean NOT NULL DEFAULT false;
ALTER TABLE permit_applications ADD COLUMN waitlisted_at timestamptz;
CREATE INDEX idx_permit_applications_waitlist ON permit_applications (permit_type_id, waitlisted_at);
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_status_check;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','granted','rejected','withdrawn','proposed','waitlisted','offered'));
