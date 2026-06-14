DELETE FROM profile_fields;
ALTER TABLE permits DROP COLUMN IF EXISTS conditional;
ALTER TABLE users   DROP COLUMN IF EXISTS profile_values;
DROP TABLE IF EXISTS profile_fields;
