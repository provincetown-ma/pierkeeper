-- Hidden towns stay off the public New England map. harbor_app may update only hidden
-- (plus website and updated_at from 0109).
ALTER TABLE towns ADD COLUMN hidden boolean NOT NULL DEFAULT false;
GRANT UPDATE (hidden) ON towns TO harbor_app;
