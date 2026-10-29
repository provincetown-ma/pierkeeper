-- Do not turn an outstanding test handoff into an ordinary handoff on rollback.
DELETE FROM auth_handoff_tokens WHERE test_login_grant <> '';
ALTER TABLE auth_handoff_tokens
  DROP COLUMN test_login_expires_at,
  DROP COLUMN test_login_grant;
