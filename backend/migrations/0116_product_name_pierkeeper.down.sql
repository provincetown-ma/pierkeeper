UPDATE compliance_providers
SET data_shared = replace(data_shared, 'PierKeeper', 'Harbor Master')
WHERE data_shared LIKE '%PierKeeper%';
