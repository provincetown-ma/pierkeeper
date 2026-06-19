-- 0055_ingest_jobs.down.sql
ALTER TABLE sonar_surveys DROP COLUMN IF EXISTS active;
DROP TABLE IF EXISTS ingest_jobs;
