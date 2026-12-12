-- 0157: Soft delete for uploaded documents.
-- Deleting an unfinalized document sets removed_at instead of removing the row or stored file.
ALTER TABLE documents ADD COLUMN removed_at timestamptz;
