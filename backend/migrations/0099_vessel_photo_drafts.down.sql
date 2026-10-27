DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM vessel_photo_drafts WHERE committed_at IS NULL) THEN
        RAISE EXCEPTION 'unpublished photo drafts remain; discard or expire them before rollback';
    END IF;
END $$;
-- Published photos and messages are independent of these consumed-draft markers.
DROP TABLE vessel_photo_drafts;
