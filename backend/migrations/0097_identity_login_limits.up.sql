-- Global identities authenticate at every host. Keep limits with the credential so
-- changing municipalities, replicas, or processes cannot reset failed attempts.
ALTER TABLE identities
  ADD COLUMN failed_login_attempts integer NOT NULL DEFAULT 0 CHECK (failed_login_attempts BETWEEN 0 AND 5),
  ADD COLUMN login_window_started_at timestamptz,
  ADD COLUMN login_locked_until timestamptz;
