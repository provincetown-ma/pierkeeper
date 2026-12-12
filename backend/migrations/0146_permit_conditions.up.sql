-- Standard conditions on permit types, snapshotted onto granted permits alongside
-- per-permit special conditions (#490). Existing rows default to ''.
-- Keeps permits.conditional (incomplete-profile conditional grant) unchanged.

ALTER TABLE permit_types
    ADD COLUMN standard_conditions text NOT NULL DEFAULT '';

ALTER TABLE permits
    ADD COLUMN standard_conditions text NOT NULL DEFAULT '',
    ADD COLUMN special_conditions text NOT NULL DEFAULT '';
