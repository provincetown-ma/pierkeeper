-- The tracker, part 3 (#304): the files that super users attach to an item or to a comment.
-- Platform data like tracker_items: no tenant_id and no RLS. Only an active super user reaches
-- this table, through the RequireSuperAdmin routes. The file itself is in the storage bucket,
-- under the key prefix "tracker/", apart from the files of the municipalities.

CREATE TABLE tracker_attachments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id               uuid NOT NULL REFERENCES tracker_items(id) ON DELETE CASCADE,
  -- NULL: a file of the item. Else the comment that the file goes with.
  comment_id            uuid REFERENCES tracker_comments(id) ON DELETE CASCADE,
  storage_key           text NOT NULL UNIQUE CHECK (storage_key LIKE 'tracker/%'),
  filename              text NOT NULL CHECK (filename <> '' AND length(filename) <= 255),
  -- The type that the server found in the bytes, never the word of the browser.
  content_type          text NOT NULL CHECK (content_type IN ('application/pdf', 'image/png', 'image/jpeg', 'text/plain; charset=utf-8')),
  size_bytes            bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  -- Who added the file (NULL for a removed account) and a snapshot of the name to show.
  uploader_identity_id  uuid REFERENCES identities(id) ON DELETE SET NULL,
  uploader_name         text NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tracker_attachments_item ON tracker_attachments (item_id, created_at);

-- The history shows each file that a super user adds or removes.
ALTER TABLE tracker_item_events DROP CONSTRAINT tracker_item_events_kind_check;
ALTER TABLE tracker_item_events ADD CONSTRAINT tracker_item_events_kind_check
  CHECK (kind IN ('created', 'changed', 'link_added', 'link_removed', 'file_added', 'file_removed'));
