-- Refuse rollback while discovered vessels remain unassigned. Never delete records or invent owners.
ALTER TABLE vessels ALTER COLUMN identity_id SET NOT NULL;
ALTER TABLE vessels DROP CONSTRAINT vessels_unknown_owner_no_insurance;
