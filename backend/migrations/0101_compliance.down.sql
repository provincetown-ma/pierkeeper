-- The compliance records are the company's evidence register. Refuse to drop them while
-- any exist; export them first. Pete Whinn keeps the super user role (a separate decision).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM compliance_reviews) OR EXISTS (SELECT 1 FROM compliance_evidence)
     OR EXISTS (SELECT 1 FROM compliance_training) OR EXISTS (SELECT 1 FROM compliance_offboarding)
     OR EXISTS (SELECT 1 FROM compliance_incidents) THEN
    RAISE EXCEPTION '0101 down: compliance records exist; export them before the rollback';
  END IF;
END $$;
DROP TABLE compliance_reminders_sent;
DROP TABLE compliance_incidents;
DROP TABLE compliance_offboarding;
DROP TABLE compliance_training;
DROP TABLE compliance_devices;
DROP TABLE compliance_providers;
DROP TABLE compliance_evidence;
DROP TABLE compliance_reviews;
DROP TABLE compliance_program;
