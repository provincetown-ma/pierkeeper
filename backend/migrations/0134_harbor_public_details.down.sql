ALTER TABLE harbor_settings
  DROP COLUMN IF EXISTS vhf_channel,
  DROP COLUMN IF EXISTS season,
  DROP COLUMN IF EXISTS description;
