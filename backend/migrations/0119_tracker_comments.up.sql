-- The tracker, part 2 (#303): the comments of an item, the history of its changes, and the
-- super users who turned the tracker emails off. Platform data like tracker_items: no
-- tenant_id and no RLS. Only an active super user reaches these tables, through the
-- RequireSuperAdmin routes.

-- A comment on an item. The author can edit it; nobody can delete it. edited_at is set at the
-- first edit and moves with each later edit.
CREATE TABLE tracker_comments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id             uuid NOT NULL REFERENCES tracker_items(id) ON DELETE CASCADE,
  -- The author (NULL for a removed account) and a snapshot of the name to show.
  author_identity_id  uuid REFERENCES identities(id) ON DELETE SET NULL,
  author_name         text NOT NULL,
  body                text NOT NULL CHECK (body <> '' AND length(body) <= 20000),
  created_at          timestamptz NOT NULL DEFAULT now(),
  edited_at           timestamptz
);
CREATE INDEX tracker_comments_item ON tracker_comments (item_id, created_at);

-- The history of an item: who filed it, who changed which field, and who added or removed a
-- link. changes is a list of {"field", "from", "to"} with the words that the page shows.
CREATE TABLE tracker_item_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id            uuid NOT NULL REFERENCES tracker_items(id) ON DELETE CASCADE,
  actor_identity_id  uuid REFERENCES identities(id) ON DELETE SET NULL,
  actor_name         text NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('created', 'changed', 'link_added', 'link_removed')),
  changes            jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(changes) = 'array'),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tracker_item_events_item ON tracker_item_events (item_id, created_at);

-- The items filed before this migration get their "created" event, so each history starts
-- with the item.
INSERT INTO tracker_item_events (item_id, actor_identity_id, actor_name, kind, created_at)
SELECT id, reporter_identity_id, reporter_name, 'created', created_at FROM tracker_items;

-- A super user who turned off the tracker emails (new items and new comments). A super user
-- with no row gets the emails.
CREATE TABLE tracker_email_opt_outs (
  identity_id  uuid PRIMARY KEY REFERENCES identities(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now()
);
