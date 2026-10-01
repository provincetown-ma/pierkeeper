DROP TABLE IF EXISTS broadcast_deliveries;
DROP TABLE IF EXISTS broadcast_recipients;
DROP TABLE IF EXISTS broadcasts;
DROP TABLE IF EXISTS admin_audit_log;
ALTER TABLE users DROP COLUMN IF EXISTS permissions;
