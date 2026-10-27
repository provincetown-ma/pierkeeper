ALTER TABLE identities
  DROP COLUMN login_locked_until,
  DROP COLUMN login_window_started_at,
  DROP COLUMN failed_login_attempts;
