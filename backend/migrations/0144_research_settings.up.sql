-- Platform-wide auto-approve settings for Authority research (#427).
-- Singleton platform table with no tenant_id and no RLS.

CREATE TABLE research_settings (
  id                     integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  auto_approve_enabled   boolean NOT NULL DEFAULT false,
  auto_approve_threshold numeric(4,3) NOT NULL DEFAULT 0.900 CHECK (auto_approve_threshold >= 0 AND auto_approve_threshold <= 1),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  updated_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL
);

INSERT INTO research_settings (id, auto_approve_enabled, auto_approve_threshold)
VALUES (1, false, 0.900)
ON CONFLICT (id) DO NOTHING;

GRANT SELECT, INSERT, UPDATE, DELETE ON research_settings TO harbor_app;
