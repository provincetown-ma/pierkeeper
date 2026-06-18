-- Per-municipality depth display unit: the HM picks feet or meters for the whole site.
-- Depth is always stored/computed in meters; this is a display preference only. Default 'ft'.
ALTER TABLE harbor_settings
    ADD COLUMN depth_unit text NOT NULL DEFAULT 'ft' CHECK (depth_unit IN ('ft','m'));
