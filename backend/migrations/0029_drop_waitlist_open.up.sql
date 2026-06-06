-- Drop the deprecated waitlist_open boolean: every reader has migrated to waitlist_mode
-- (none | always | when_full). The capacity-waitlist model (migration 0028) is the source
-- of truth; waitlist_open is no longer read anywhere.
ALTER TABLE permit_types DROP COLUMN waitlist_open;
