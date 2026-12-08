-- The tracker emails, by kind, and the one-click unsubscribe link. Platform data like
-- tracker_items: no tenant_id and no RLS.

-- A row is a super user who turned off one or both kinds of tracker email. A row that
-- existed before this migration turned off both, so both columns start true.
ALTER TABLE tracker_email_opt_outs
  ADD COLUMN new_items_off    boolean NOT NULL DEFAULT true,
  ADD COLUMN new_comments_off boolean NOT NULL DEFAULT true;

-- The unsubscribe link of one tracker email. The server keeps only the SHA-256 hash of the
-- token (convention 16). The link turns off the kind of email that it came in.
CREATE TABLE tracker_email_unsubscribe_tokens (
  token_hash   bytea PRIMARY KEY,
  identity_id  uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('new_items', 'new_comments')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tracker_email_unsubscribe_tokens_created_at ON tracker_email_unsubscribe_tokens (created_at);
