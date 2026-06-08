-- Remove the built-in vessel types seeded by the up migration (their fields cascade).
-- Mirrors 0025's down, which deletes its seeded mooring permit types. (A tenant that has
-- already created vessels referencing these types would block the delete — acceptable for
-- a rollback/down on a fresh DB.)
DELETE FROM vessel_types WHERE built_in = true;
