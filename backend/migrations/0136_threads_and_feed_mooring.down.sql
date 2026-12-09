DROP TABLE mooring_message_reads;
DROP TABLE mooring_messages;
DROP TABLE mooring_threads;

DROP TABLE person_message_reads;
DROP TABLE person_messages;
DROP TABLE person_threads;

DROP INDEX idx_activity_feed_mooring;
ALTER TABLE activity_feed
    DROP CONSTRAINT activity_feed_tenant_mooring_fkey,
    DROP COLUMN mooring_id;

ALTER TABLE moorings
    DROP CONSTRAINT moorings_tenant_id_id_key;
