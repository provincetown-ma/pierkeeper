ALTER TABLE moorings
  DROP COLUMN IF EXISTS field_values,
  DROP COLUMN IF EXISTS transient_use,
  DROP COLUMN IF EXISTS rated_capacity_ft,
  DROP COLUMN IF EXISTS season,
  DROP COLUMN IF EXISTS use_class,
  DROP COLUMN IF EXISTS physical_state;
