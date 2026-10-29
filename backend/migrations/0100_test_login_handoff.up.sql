ALTER TABLE auth_handoff_tokens
  ADD COLUMN test_login_grant text NOT NULL DEFAULT '',
  ADD COLUMN test_login_expires_at timestamptz;
