-- Slice 1: richer mooring-application intake. Applicant name/email stay on the user
-- account; phone + vessel details are per-application (snapshot at submission). Columns
-- are NOT NULL DEFAULT '' / nullable so existing rows are valid; presence is enforced
-- at submit time in the application service.
ALTER TABLE mooring_applications
  ADD COLUMN applicant_phone text NOT NULL DEFAULT '',
  ADD COLUMN vessel_name     text NOT NULL DEFAULT '',
  ADD COLUMN vessel_type     text NOT NULL DEFAULT '',
  ADD COLUMN vessel_loa_ft   double precision;
