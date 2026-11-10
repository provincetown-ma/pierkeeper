-- Copy identities.phone back into profile_values as stored. The column keeps its value.
-- A profile value that is already there stays.
UPDATE identities
SET profile_values = profile_values || jsonb_build_object('phone', phone)
WHERE phone IS NOT NULL AND COALESCE(profile_values->>'phone', '') = '';
