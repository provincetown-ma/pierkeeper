-- 0085: a person's profile photo. The identity is global (0045), so the photo is too: one
-- picture per person, shown in every municipality. The bytes live in the object store
-- (identity-photos/<identityId>/<uuid>[.thumb.jpg]); only the keys live here.
ALTER TABLE identities ADD COLUMN photo_key text NOT NULL DEFAULT '';
ALTER TABLE identities ADD COLUMN photo_thumb_key text NOT NULL DEFAULT '';
ALTER TABLE identities ADD COLUMN photo_content_type text NOT NULL DEFAULT '';
ALTER TABLE identities ADD COLUMN photo_updated_at timestamptz;
