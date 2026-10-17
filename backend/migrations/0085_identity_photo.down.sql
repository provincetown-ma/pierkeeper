-- Refuse while a person has a photo: the down would lose the pointer to it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM identities WHERE photo_key <> '') THEN
    RAISE EXCEPTION '0085 down: a person has a profile photo; clear it first';
  END IF;
END $$;
ALTER TABLE identities DROP COLUMN photo_updated_at;
ALTER TABLE identities DROP COLUMN photo_content_type;
ALTER TABLE identities DROP COLUMN photo_thumb_key;
ALTER TABLE identities DROP COLUMN photo_key;
