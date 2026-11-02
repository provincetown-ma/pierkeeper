-- The company's security program (201 CMR 17.00, #10, #266). Platform tables: no tenant_id
-- and no RLS, like tenants and platform_audit_log. Only RequireSuperAdmin routes reach them.

CREATE TABLE compliance_program (
  id                      smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1), -- one row
  legal_entity            text NOT NULL DEFAULT '',
  responsible_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  backup_identity_id      uuid REFERENCES identities(id) ON DELETE SET NULL,
  adopted_on              date,
  adopted_by_identity_id  uuid REFERENCES identities(id) ON DELETE SET NULL,
  next_review_on          date,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- A program review: the checklist answers (jsonb: question key -> true/false), notes.
CREATE TABLE compliance_reviews (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reviewed_on            date NOT NULL,
  reviewer_identity_id   uuid REFERENCES identities(id) ON DELETE SET NULL,
  reviewer_email         text NOT NULL DEFAULT '',
  checklist              jsonb NOT NULL DEFAULT '{}',
  notes                  text NOT NULL DEFAULT '',
  next_review_on         date NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now()
);

-- The evidence register. The file (optional) is in the bucket under compliance/.
CREATE TABLE compliance_evidence (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement           text NOT NULL,
  title                 text NOT NULL CHECK (title <> ''),
  notes                 text NOT NULL DEFAULT '',
  recorded_on           date NOT NULL,
  recorded_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  recorded_by_email     text NOT NULL DEFAULT '',
  next_review_on        date,
  storage_key           text NOT NULL DEFAULT '',
  filename              text NOT NULL DEFAULT '',
  content_type          text NOT NULL DEFAULT '',
  size_bytes            bigint NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE compliance_providers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text NOT NULL UNIQUE CHECK (name <> ''),
  purpose            text NOT NULL DEFAULT '',
  data_shared        text NOT NULL DEFAULT '',
  certifications     text NOT NULL DEFAULT '',
  terms_state        text NOT NULL DEFAULT 'action_needed' CHECK (terms_state IN ('accepted','action_needed')),
  terms_notes        text NOT NULL DEFAULT '',
  incident_terms     text NOT NULL DEFAULT '',
  actions            text NOT NULL DEFAULT '',
  links              jsonb NOT NULL DEFAULT '[]', -- [{label, url}]
  reviewed_on        date,
  next_review_on     date,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE compliance_devices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_identity_id   uuid REFERENCES identities(id) ON DELETE SET NULL,
  name                text NOT NULL CHECK (name <> ''),
  operating_system    text NOT NULL DEFAULT '',
  disk_encrypted      boolean NOT NULL DEFAULT false,
  automatic_updates   boolean NOT NULL DEFAULT false,
  firewall_on         boolean NOT NULL DEFAULT false,
  malware_protection  boolean NOT NULL DEFAULT false,
  notes               text NOT NULL DEFAULT '',
  checked_on          date NOT NULL,
  next_check_on       date NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- One row per confirmation of the built-in briefing.
CREATE TABLE compliance_training (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id      uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  briefing_version text NOT NULL,
  confirmed_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX compliance_training_identity ON compliance_training (identity_id, confirmed_at DESC);

-- steps: jsonb step key -> 'open' | 'done' | 'not_applicable'.
CREATE TABLE compliance_offboarding (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_name           text NOT NULL CHECK (person_name <> ''),
  person_email          text NOT NULL DEFAULT '',
  steps                 jsonb NOT NULL DEFAULT '{}',
  notes                 text NOT NULL DEFAULT '',
  started_on            date NOT NULL,
  completed_on          date,
  recorded_by_email     text NOT NULL DEFAULT '',
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE compliance_incidents (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                   text NOT NULL CHECK (kind IN ('drill','incident')),
  occurred_on            date NOT NULL,
  title                  text NOT NULL CHECK (title <> ''),
  summary                text NOT NULL DEFAULT '',
  participants           text NOT NULL DEFAULT '',
  actions                text NOT NULL DEFAULT '',
  personal_info_involved boolean NOT NULL DEFAULT false,
  notices                text NOT NULL DEFAULT '',
  follow_up              text NOT NULL DEFAULT '',
  recorded_by_email      text NOT NULL DEFAULT '',
  created_at             timestamptz NOT NULL DEFAULT now()
);

-- One row per reminder sent: the job never sends the same reminder twice, also after a restart.
CREATE TABLE compliance_reminders_sent (
  item_key  text NOT NULL,
  due_on    date NOT NULL,
  stage     text NOT NULL, -- '30d' | 'due' | 'late-<n>'
  sent_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_key, due_on, stage)
);

-- Decisions of November 2, 2026 (Arel): Pete Whinn is a super user and the backup; Arel English
-- is the responsible person; the legal entity is Menantic Aviation LLC. An account that does
-- not exist (a fresh database) is left empty, and the console asks for it.
UPDATE identities SET is_platform_admin = true WHERE lower(email) = 'peter.whinn@gmail.com';
INSERT INTO compliance_program (legal_entity, responsible_identity_id, backup_identity_id)
SELECT 'Menantic Aviation LLC',
       (SELECT id FROM identities WHERE lower(email) = 'arelenglish@gmail.com'),
       (SELECT id FROM identities WHERE lower(email) = 'peter.whinn@gmail.com');
INSERT INTO platform_audit_log (actor_email, action, detail)
SELECT 'migration 0101', 'platform.super_user.grant', jsonb_build_object('identityId', id, 'email', email)
FROM identities WHERE lower(email) = 'peter.whinn@gmail.com';
