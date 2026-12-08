-- Add Census kind and suggested slug to towns.
-- Existing rows backfill a normalized name-state slug, with the geoid appended on collisions.
-- harbor_app keeps SELECT only on both columns (no UPDATE grant).
ALTER TABLE towns
  ADD COLUMN census_kind text NOT NULL DEFAULT '',
  ADD COLUMN suggested_slug text;

WITH base AS (
  SELECT
    geoid,
    CASE
      WHEN name_part = '' THEN geoid
      WHEN char_length(name_part) + 1 + char_length(state_part) > 80
        THEN COALESCE(NULLIF(trim(trailing '-' FROM left(name_part, 80 - 1 - char_length(state_part))), ''), geoid) || '-' || state_part
      ELSE name_part || '-' || state_part
    END AS slug_base
  FROM (
    SELECT
      geoid,
      trim(both '-' FROM regexp_replace(replace(replace(lower(name), '''', ''), U&'\2019', ''), '[^a-z0-9]+', '-', 'g')) AS name_part,
      lower(state) AS state_part
    FROM towns
  ) parts
),
counted AS (
  SELECT
    geoid,
    slug_base,
    COUNT(*) OVER (PARTITION BY slug_base) AS dup_count,
    trim(trailing '-' FROM left(slug_base, 80 - 1 - char_length(geoid))) AS truncated_prefix
  FROM base
)
UPDATE towns t
SET suggested_slug = CASE
  WHEN c.dup_count > 1 THEN
    CASE
      WHEN c.truncated_prefix = '' THEN c.geoid
      ELSE c.truncated_prefix || '-' || c.geoid
    END
  ELSE c.slug_base
END
FROM counted c
WHERE t.geoid = c.geoid;

ALTER TABLE towns
  ALTER COLUMN suggested_slug SET NOT NULL,
  ADD CONSTRAINT towns_suggested_slug_key UNIQUE (suggested_slug),
  ADD CONSTRAINT towns_suggested_slug_check CHECK (suggested_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(suggested_slug) <= 80);
