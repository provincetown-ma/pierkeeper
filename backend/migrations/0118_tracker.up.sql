-- The tracker of the platform console (#301): the bugs and the feature requests about PierKeeper
-- itself. Platform data: no municipality owns it, so the tables have no tenant_id and no RLS
-- (like platform_audit_log and the compliance tables). Only an active super user reads or
-- writes them, through the RequireSuperAdmin routes.
--
-- Later parts add their own tables that point at tracker_items: comments and history (#303),
-- attachments (#304), the import and the API key (#305). The feedback button (#25) files items
-- with source 'feedback'. The import from GitHub sets source 'import' and github_issue_number,
-- which keeps a second import from copying an issue again.

CREATE SEQUENCE tracker_item_number_seq;

CREATE TABLE tracker_items (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The number that people use ("item 12"). It never changes.
  number                     integer NOT NULL UNIQUE DEFAULT nextval('tracker_item_number_seq'),
  kind                       text NOT NULL CHECK (kind IN ('bug', 'feature')),
  title                      text NOT NULL CHECK (title <> '' AND length(title) <= 200),
  -- The two parts of a feature.
  what_it_does               text NOT NULL DEFAULT '',
  how_it_does_it             text NOT NULL DEFAULT '',
  -- The three parts of a bug.
  what_happened              text NOT NULL DEFAULT '',
  what_should_have_happened  text NOT NULL DEFAULT '',
  steps_to_recreate          text NOT NULL DEFAULT '',
  -- The columns of the board, and the two ways to close an item without the work.
  status                     text NOT NULL DEFAULT 'backlog' CHECK (status IN
                               ('backlog', 'refinement', 'ready', 'in_progress', 'in_review', 'done',
                                'will_not_do', 'duplicate')),
  duplicate_of_id            uuid REFERENCES tracker_items(id) ON DELETE SET NULL,
  -- NULL is no priority (work in review or done has none).
  priority                   text CHECK (priority IN ('P1', 'P2', 'P3')),
  areas                      text[] NOT NULL DEFAULT '{}' CHECK (areas <@ ARRAY[
                               'security', 'data', 'billing', 'permits', 'maps', 'messaging',
                               'vessels', 'inventory', 'accounts', 'mobile', 'platform']::text[]),
  verified                   boolean NOT NULL DEFAULT false,
  partly_built               boolean NOT NULL DEFAULT false,
  -- The municipality and the page that the item is about (both optional).
  tenant_id                  uuid REFERENCES tenants(id) ON DELETE SET NULL,
  page_url                   text NOT NULL DEFAULT '',
  -- Who filed it: the account (NULL for an imported issue or a removed account) and a
  -- snapshot of the name to show (an email, or a GitHub login for an import).
  reporter_identity_id       uuid REFERENCES identities(id) ON DELETE SET NULL,
  reporter_name              text NOT NULL,
  source                     text NOT NULL DEFAULT 'console' CHECK (source IN ('console', 'feedback', 'import')),
  github_issue_number        integer UNIQUE,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  -- Set when the item reaches done, will_not_do or duplicate; NULL while it is open.
  closed_at                  timestamptz,
  CONSTRAINT tracker_items_duplicate CHECK ((status = 'duplicate') = (duplicate_of_id IS NOT NULL)),
  CONSTRAINT tracker_items_not_own_duplicate CHECK (duplicate_of_id IS NULL OR duplicate_of_id <> id)
);
ALTER SEQUENCE tracker_item_number_seq OWNED BY tracker_items.number;
-- The default privileges of 0005 cover tables only: the server needs the sequence for a new number.
GRANT USAGE, SELECT ON SEQUENCE tracker_item_number_seq TO harbor_app;
CREATE INDEX tracker_items_updated ON tracker_items (updated_at DESC);
CREATE INDEX tracker_items_status ON tracker_items (status);

-- The GitHub pull requests and commits of an item.
CREATE TABLE tracker_item_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     uuid NOT NULL REFERENCES tracker_items(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('pull_request', 'commit')),
  url         text NOT NULL CHECK (url LIKE 'https://github.com/%'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, url)
);
CREATE INDEX tracker_item_links_item ON tracker_item_links (item_id, created_at);
