-- Remove only the records 0102 added, by their names and title. Entries a super user
-- added or changed later stay; a provider's later review keeps its row.
DELETE FROM compliance_evidence WHERE title = 'Who can reach production data (November 2, 2026)' AND recorded_by_email = 'review of November 2, 2026';
DELETE FROM compliance_devices WHERE name = 'Arel''s Mac' AND checked_on = '2026-11-02';
DELETE FROM compliance_providers WHERE name IN ('Railway','Postmark','Stripe','Anthropic','GitHub') AND reviewed_on = '2026-11-02';
