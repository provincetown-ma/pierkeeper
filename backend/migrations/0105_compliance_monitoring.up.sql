-- The rest of #10 in the console (#266, November 2, 2026): legal applicability and incident
-- contacts on the program, findings of the automatic monitoring (17.04(4)), and the evidence
-- of two checks made that day.

ALTER TABLE compliance_program
  ADD COLUMN legal_confirmed_on date,
  ADD COLUMN legal_confirmed_by text NOT NULL DEFAULT '',  -- the lawyer or firm
  ADD COLUMN legal_notes        text NOT NULL DEFAULT '',  -- what applies, and the data it covers
  ADD COLUMN backup_contact     text NOT NULL DEFAULT '',  -- how to reach the backup in an incident
  ADD COLUMN counsel_contact    text NOT NULL DEFAULT '',
  ADD COLUMN municipal_contacts text NOT NULL DEFAULT '';  -- each municipality's security contact

-- One row per unusual pattern the daily check finds. key keeps one finding per pattern and
-- period, so the check never reports the same thing twice.
CREATE TABLE compliance_monitoring_findings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key               text NOT NULL UNIQUE,
  kind              text NOT NULL CHECK (kind IN ('bulk_documents_day','bulk_documents_month','repeated_locks','many_locks')),
  summary           text NOT NULL,
  found_on          date NOT NULL, -- when the check found it
  event_on          date NOT NULL, -- when the activity happened (the last day of it)
  reviewed_on       date,
  reviewed_by_email text NOT NULL DEFAULT '',
  review_note       text NOT NULL DEFAULT '',
  created_at        timestamptz NOT NULL DEFAULT now()
);

INSERT INTO compliance_evidence (requirement, title, notes, recorded_on, recorded_by_email, next_review_on) VALUES
('17.04(1)', 'Secure sign-in controls (November 2, 2026)',
 'In the code and on production since October 28, 2026: passwords hashed with argon2id, at least 10 characters, checked on the server; one-time links stored as hashes, with expiry and single use; only active accounts and memberships sign in; 5 wrong passwords in 15 minutes lock the account for 15 minutes (migration 0097); locks are recorded in the Logbook. Tests: TestAuthMatrix, TestLoginAttemptLimits, password_policy_test.go.',
 '2026-11-02', 'review of November 2, 2026', '2027-11-02'),
('17.04(3)', 'Encryption in transit (November 2, 2026)',
 'Checked on November 2, 2026: the public sites use HTTPS; the document bucket ENDPOINT is https on staging (read from Railway) and on production (confirmed by Arel English); the database connection uses the Railway private network, not a public network; email goes to Postmark at https://api.postmarkapp.com; Stripe and Anthropic are called over HTTPS by their SDKs.',
 '2026-11-02', 'review of November 2, 2026', '2027-11-02');
