-- Store chronological status and priority transitions for tracker items (#460).
-- Platform table with no RLS (harbor_app receives grants via 0005 default privileges).

CREATE TABLE tracker_item_transitions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq         bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  item_id     uuid NOT NULL REFERENCES tracker_items(id) ON DELETE CASCADE,
  at          timestamptz NOT NULL DEFAULT now(),
  status      text NOT NULL CHECK (status IN
                ('backlog', 'refinement', 'ready', 'in_progress', 'staging_review',
                 'ready_to_promote', 'done', 'will_not_do', 'duplicate')),
  priority    text CHECK (priority IN ('P1', 'P2', 'P3')),
  origin_key  text UNIQUE CHECK (origin_key IS NULL OR (origin_key <> '' AND length(origin_key) <= 200))
);

CREATE INDEX tracker_item_transitions_item
  ON tracker_item_transitions (item_id, at, seq, id);
CREATE INDEX tracker_item_transitions_at
  ON tracker_item_transitions (at, item_id);
