-- 0045_identities.down.sql
-- Shape-reversible only: the email-collapse is lossy (cannot un-merge). Drops the table.
DROP TABLE IF EXISTS identities;
