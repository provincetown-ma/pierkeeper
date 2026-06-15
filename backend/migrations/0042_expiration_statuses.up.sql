-- Expiration engine (slice 3a): widen the moorings status CHECK to add the expiration
-- lifecycle statuses, and add the freed-mooring offer pointer to permit_applications.
--
-- New mooring statuses:
--   expired_reserved — the permit lapsed into its renewal grace period; the mooring is still
--                      reserved for the (lapsing) holder, pending renewal.
--   expired          — the permit fully lapsed (grace exhausted) with no waitlist taker; the
--                      mooring is hidden from the public map until the HM acts (slice 3b).
--   removed          — the HM removed the physical mooring (slice 3b button).
--   derelict         — the HM flagged the mooring as derelict (slice 3b button).
-- The constraint is a named constraint so 0014's anonymous CHECK can be dropped + re-added.
ALTER TABLE moorings DROP CONSTRAINT moorings_status_check;
ALTER TABLE moorings ADD CONSTRAINT moorings_status_check
  CHECK (status IN ('available','applied_for','assigned','inactive',
                    'expired_reserved','expired','removed','derelict'));

-- The specific freed mooring offered to a waitlisted applicant when an expired permit's
-- mooring is handed down the line. Nullable; ON DELETE SET NULL so deleting the mooring
-- doesn't orphan the application. Cleared once the offer is granted or re-offered.
ALTER TABLE permit_applications
  ADD COLUMN offered_mooring_id uuid REFERENCES moorings(id) ON DELETE SET NULL;
