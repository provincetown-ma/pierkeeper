-- The profile field "phone" and identities.phone were two copies of one value (issue #15).
-- Move each profile value that reads as a phone number into identities.phone, where that
-- column is empty. Same rules as phone.Normalize: a "+" number keeps its country code (8 to 15
-- digits); a US or Canadian number has 10 digits, or 11 with a leading 1, and the area code and
-- exchange start with 2 to 9. A value that does not read as a phone ("call after 5") stays in
-- profile_values. An identity that already has a phone keeps it and its profile value.
WITH c AS (
    SELECT id,
           regexp_replace(profile_values->>'phone', '[\s.()\-]', '', 'g') AS t
    FROM identities
    WHERE phone IS NULL AND jsonb_typeof(profile_values->'phone') = 'string'
), n AS (
    SELECT id,
           CASE
               WHEN t ~ '^\+[1-9][0-9]{7,14}$' THEN t
               WHEN t ~ '^1?[2-9][0-9]{2}[2-9][0-9]{6}$' THEN '+1' || right(t, 10)
           END AS e164
    FROM c
)
UPDATE identities i
SET phone = n.e164, profile_values = i.profile_values - 'phone'
FROM n
WHERE i.id = n.id AND n.e164 IS NOT NULL;
