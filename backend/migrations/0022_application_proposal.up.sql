-- Counter-proposal (Slice 4a): the harbor master proposes a different location the
-- applicant accepts. Adds a `proposed` status + the proposed point/permit.
ALTER TABLE mooring_applications
  ADD COLUMN proposed_point          geometry(Point, 4326),
  ADD COLUMN proposed_permit_number  text NOT NULL DEFAULT '';
ALTER TABLE mooring_applications DROP CONSTRAINT mooring_applications_status_check;
ALTER TABLE mooring_applications ADD CONSTRAINT mooring_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','assigned','rejected','withdrawn','proposed'));
