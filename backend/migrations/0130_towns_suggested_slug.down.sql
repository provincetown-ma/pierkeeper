ALTER TABLE towns
  DROP CONSTRAINT towns_suggested_slug_check,
  DROP CONSTRAINT towns_suggested_slug_key,
  DROP COLUMN suggested_slug,
  DROP COLUMN census_kind;
