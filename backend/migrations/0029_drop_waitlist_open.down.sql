-- Re-add waitlist_open and backfill from waitlist_mode (the inverse of 0028's UPDATE):
-- a type that always waitlists had the old open flag set.
ALTER TABLE permit_types ADD COLUMN waitlist_open boolean NOT NULL DEFAULT false;
UPDATE permit_types SET waitlist_open = true WHERE waitlist_mode = 'always';
