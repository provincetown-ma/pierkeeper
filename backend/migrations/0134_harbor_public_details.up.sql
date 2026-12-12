-- Store public harbor summary fields shown on the Tideline town sheet (#344).
ALTER TABLE harbor_settings
  ADD COLUMN description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 400),
  ADD COLUMN season text NOT NULL DEFAULT '' CHECK (char_length(season) <= 120),
  ADD COLUMN vhf_channel text NOT NULL DEFAULT '' CHECK (char_length(vhf_channel) <= 40);
