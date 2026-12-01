-- The product is PierKeeper since December 1, 2026. The provider records of the compliance
-- section still said "Harbor Master". The evidence record that names the Railway project
-- "Harbor Master" stays: that is the name of the project.
UPDATE compliance_providers
SET data_shared = replace(data_shared, 'Harbor Master', 'PierKeeper')
WHERE data_shared LIKE '%Harbor Master%';
