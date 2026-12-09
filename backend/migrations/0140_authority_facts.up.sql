-- Authority facts: open, typed fields with sources (#424).
-- Platform tables with no tenant_id and no RLS: every New England town can hold facts,
-- whether it is a PierKeeper customer or not. harbor_app receives default CRUD grants
-- from migration 0005.

CREATE TABLE authority_fields (
  key                  text PRIMARY KEY CHECK (
                         key ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'
                         AND split_part(key, '.', 1) = group_key
                       ),
  label                text NOT NULL CHECK (btrim(label) <> '' AND char_length(label) <= 120),
  group_key            text NOT NULL CHECK (group_key IN (
                         'office', 'moorings', 'slips', 'transient', 'launch_ramp', 'links'
                       )),
  value_type           text NOT NULL CHECK (value_type IN (
                         'text', 'link', 'phone', 'email', 'boolean', 'number', 'date_range', 'rate'
                       )),
  unit                 text CHECK (unit IS NULL OR (btrim(unit) <> '' AND char_length(unit) <= 40)),
  is_public            boolean NOT NULL DEFAULT true,
  comparable           boolean NOT NULL DEFAULT false,
  state                text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed', 'approved', 'rejected')),
  built_in             boolean NOT NULL DEFAULT false,
  sort_order           integer NOT NULL DEFAULT 0,
  rejection_reason     text,
  proposer_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  proposer_name        text NOT NULL DEFAULT '',
  reviewer_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  reviewer_name        text NOT NULL DEFAULT '',
  reviewed_at          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_authority_fields_group_order ON authority_fields (group_key, sort_order, key);
CREATE INDEX idx_authority_fields_state ON authority_fields (state, group_key, sort_order);

CREATE TABLE authority_facts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  town_geoid           text NOT NULL REFERENCES towns(geoid) ON DELETE CASCADE,
  field_key            text NOT NULL REFERENCES authority_fields(key) ON DELETE RESTRICT,
  value                jsonb NOT NULL,
  qualifiers           jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(qualifiers) = 'object'),
  qualifier_key        text NOT NULL DEFAULT '',
  display_order        integer NOT NULL DEFAULT 0,
  source_url           text NOT NULL CHECK (source_url ~* '^https?://[^[:space:]]+$'),
  source_kind          text NOT NULL CHECK (source_kind IN ('official', 'state', 'vendor_portal')),
  linked_from_url      text CHECK (linked_from_url IS NULL OR linked_from_url ~* '^https?://[^[:space:]]+$'),
  quote                text NOT NULL DEFAULT '' CHECK (char_length(quote) <= 300),
  read_at              timestamptz NOT NULL DEFAULT now(),
  last_confirmed_at    timestamptz,
  confidence           double precision CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  state                text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed', 'approved', 'rejected', 'superseded')),
  auto_approved        boolean NOT NULL DEFAULT false,
  edited_by_reviewer   boolean NOT NULL DEFAULT false,
  rejection_reason     text,
  proposer_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  proposer_name        text NOT NULL DEFAULT '',
  reviewer_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  reviewer_name        text NOT NULL DEFAULT '',
  reviewed_at          timestamptz,
  superseded_by_fact_id uuid REFERENCES authority_facts(id) ON DELETE SET NULL,
  superseded_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT authority_facts_not_self_superseded CHECK (superseded_by_fact_id IS NULL OR superseded_by_fact_id <> id),
  CONSTRAINT authority_facts_superseded_pair CHECK ((superseded_by_fact_id IS NULL) = (superseded_at IS NULL)),
  CONSTRAINT authority_facts_superseded_state CHECK ((state = 'superseded') = (superseded_by_fact_id IS NOT NULL))
);

-- Enforce one approved fact per (town_geoid, field_key, qualifier_key) slot.
CREATE UNIQUE INDEX idx_authority_facts_approved_slot
  ON authority_facts (town_geoid, field_key, qualifier_key)
  WHERE state = 'approved';

CREATE INDEX idx_authority_facts_town_state
  ON authority_facts (town_geoid, state, display_order, created_at);

CREATE INDEX idx_authority_facts_field_state
  ON authority_facts (field_key, state);

-- Seed the 31 approved v1 fields.
INSERT INTO authority_fields (key, label, group_key, value_type, unit, is_public, comparable, state, built_in, sort_order) VALUES
  -- office (7)
  ('office.official_website', 'Official website', 'office', 'link', NULL, true, false, 'approved', true, 10),
  ('office.harbor_page', 'Harbor page', 'office', 'link', NULL, true, false, 'approved', true, 20),
  ('office.phone', 'Office phone', 'office', 'phone', NULL, true, false, 'approved', true, 30),
  ('office.email', 'Office email', 'office', 'email', NULL, true, false, 'approved', true, 40),
  ('office.address', 'Office address', 'office', 'text', NULL, true, false, 'approved', true, 50),
  ('office.hours', 'Office hours', 'office', 'text', NULL, true, false, 'approved', true, 60),
  ('office.vhf_channels', 'VHF channels', 'office', 'text', NULL, true, false, 'approved', true, 70),
  -- moorings (8)
  ('moorings.how_to_get', 'How to get a mooring', 'moorings', 'text', NULL, true, false, 'approved', true, 10),
  ('moorings.application_link', 'Mooring application link', 'moorings', 'link', NULL, true, false, 'approved', true, 20),
  ('moorings.waitlist', 'Mooring waitlist', 'moorings', 'boolean', NULL, true, true, 'approved', true, 30),
  ('moorings.waitlist_link', 'Mooring waitlist link', 'moorings', 'link', NULL, true, false, 'approved', true, 40),
  ('moorings.waitlist_standings_link', 'Mooring waitlist standings link', 'moorings', 'link', NULL, true, false, 'approved', true, 50),
  ('moorings.waitlist_fee', 'Mooring waitlist fee', 'moorings', 'rate', 'USD', true, true, 'approved', true, 60),
  ('moorings.seasonal_fee', 'Seasonal mooring fee', 'moorings', 'rate', 'USD', true, true, 'approved', true, 70),
  ('moorings.fees_link', 'Mooring fees link', 'moorings', 'link', NULL, true, false, 'approved', true, 80),
  -- slips (8)
  ('slips.how_to_get', 'How to get a slip', 'slips', 'text', NULL, true, false, 'approved', true, 10),
  ('slips.application_link', 'Slip application link', 'slips', 'link', NULL, true, false, 'approved', true, 20),
  ('slips.waitlist', 'Slip waitlist', 'slips', 'boolean', NULL, true, true, 'approved', true, 30),
  ('slips.waitlist_link', 'Slip waitlist link', 'slips', 'link', NULL, true, false, 'approved', true, 40),
  ('slips.waitlist_standings_link', 'Slip waitlist standings link', 'slips', 'link', NULL, true, false, 'approved', true, 50),
  ('slips.waitlist_fee', 'Slip waitlist fee', 'slips', 'rate', 'USD', true, true, 'approved', true, 60),
  ('slips.seasonal_fee', 'Seasonal slip fee', 'slips', 'rate', 'USD', true, true, 'approved', true, 70),
  ('slips.fees_link', 'Slip fees link', 'slips', 'link', NULL, true, false, 'approved', true, 80),
  -- transient (4)
  ('transient.booking_method', 'Transient booking method', 'transient', 'text', NULL, true, false, 'approved', true, 10),
  ('transient.booking_link', 'Transient booking link', 'transient', 'link', NULL, true, false, 'approved', true, 20),
  ('transient.season', 'Transient season', 'transient', 'date_range', NULL, true, true, 'approved', true, 30),
  ('transient.night_rate', 'Transient night rate', 'transient', 'rate', 'USD', true, true, 'approved', true, 40),
  -- launch_ramp (2)
  ('launch_ramp.fee', 'Launch ramp fee', 'launch_ramp', 'rate', 'USD', true, true, 'approved', true, 10),
  ('launch_ramp.link', 'Launch ramp link', 'launch_ramp', 'link', NULL, true, false, 'approved', true, 20),
  -- links (2)
  ('links.regulations', 'Harbor regulations link', 'links', 'link', NULL, true, false, 'approved', true, 10),
  ('links.forms', 'Harbor forms link', 'links', 'link', NULL, true, false, 'approved', true, 20);
