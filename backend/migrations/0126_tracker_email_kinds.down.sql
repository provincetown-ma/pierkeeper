DROP TABLE tracker_email_unsubscribe_tokens;
-- A super user who turned off only one kind keeps no row: the old table turns off both.
DELETE FROM tracker_email_opt_outs WHERE NOT (new_items_off AND new_comments_off);
ALTER TABLE tracker_email_opt_outs DROP COLUMN new_comments_off, DROP COLUMN new_items_off;
