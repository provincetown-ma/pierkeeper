REVOKE UPDATE (hidden) ON towns FROM harbor_app;
ALTER TABLE towns DROP COLUMN hidden;
