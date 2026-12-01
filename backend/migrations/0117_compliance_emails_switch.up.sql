-- A super user turns the compliance emails on or off (the Program page of the console).
-- They are OFF until a super user turns them on: the reminders of due items and the emails
-- about the findings of the monitoring. The findings and the Overview do not change.
ALTER TABLE compliance_program ADD COLUMN emails_enabled boolean NOT NULL DEFAULT false;
