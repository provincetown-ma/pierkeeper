DROP TABLE IF EXISTS activity_subject_tags;

ALTER TABLE activity_feed
    DROP CONSTRAINT IF EXISTS activity_feed_tenant_id_id_key;
