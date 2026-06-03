-- Slice 2: a mooring is self-describing once assigned. Vessel + holder are snapshotted
-- from the application at assign; the permit number is entered by the harbor master.
-- (Slice 3 reads these directly for the public/HM mooring popups.)
ALTER TABLE moorings
  ADD COLUMN permit_number text NOT NULL DEFAULT '',
  ADD COLUMN holder_name   text NOT NULL DEFAULT '',
  ADD COLUMN vessel_name   text NOT NULL DEFAULT '',
  ADD COLUMN vessel_type   text NOT NULL DEFAULT '',
  ADD COLUMN vessel_loa_ft double precision;
