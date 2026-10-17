-- Refuse while there is data the down would lose.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM vessel_photos) THEN
    RAISE EXCEPTION '0084 down: vessel_photos has rows; delete them first';
  END IF;
  IF EXISTS (SELECT 1 FROM vessels WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0084 down: a vessel is removed (removed_at set); clear it first';
  END IF;
END $$;
ALTER TABLE vessels DROP COLUMN hero_photo_id;
ALTER TABLE vessels DROP COLUMN removed_at;
DROP TABLE vessel_photos;
