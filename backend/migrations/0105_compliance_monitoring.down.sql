DELETE FROM compliance_evidence WHERE recorded_by_email = 'review of November 2, 2026'
  AND title IN ('Secure sign-in controls (November 2, 2026)', 'Encryption in transit (November 2, 2026)');
DROP TABLE compliance_monitoring_findings;
ALTER TABLE compliance_program
  DROP COLUMN legal_confirmed_on, DROP COLUMN legal_confirmed_by, DROP COLUMN legal_notes,
  DROP COLUMN backup_contact, DROP COLUMN counsel_contact, DROP COLUMN municipal_contacts;
