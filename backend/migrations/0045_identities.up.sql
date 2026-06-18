-- 0045_identities.up.sql
-- The global identity: one account per email across the whole platform. Owns the
-- credential, the super-admin capability, and the global applicant-profile values.
-- NOT tenant-scoped, NO RLS (cross-tenant by nature, like the former platform_admins).
CREATE TABLE identities (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email             text NOT NULL UNIQUE,           -- lowercased; the one global credential key
  password_hash     text,                           -- nullable => unclaimed (argon2id)
  email_verified_at timestamptz,
  display_name      text,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated')),
  is_platform_admin boolean NOT NULL DEFAULT false, -- folds super-admin
  profile_values    jsonb NOT NULL DEFAULT '{}',    -- global applicant-profile answers, keyed by field_key
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Backfill identities by collapsing on lowercased email across users + platform_admins.
-- Most-recent source by created_at wins for the credential + display_name + verification.
-- profile_values merged most-recent-wins per key; is_platform_admin if any platform_admin.
INSERT INTO identities (email, password_hash, email_verified_at, display_name, status, is_platform_admin, profile_values, created_at)
SELECT
  src.email,
  (array_agg(src.password_hash     ORDER BY src.created_at DESC))[1],
  (array_agg(src.email_verified_at ORDER BY src.created_at DESC))[1],
  (array_agg(src.display_name      ORDER BY src.created_at DESC))[1],
  CASE WHEN bool_or(src.status = 'active') THEN 'active' ELSE 'deactivated' END,
  bool_or(src.is_platform_admin),
  COALESCE((
    SELECT jsonb_object_agg(k, v)
    FROM (
      SELECT DISTINCT ON (kv.key) kv.key AS k, kv.value AS v
      FROM (
        SELECT u2.created_at, j.key, j.value
        FROM users u2, jsonb_each(u2.profile_values) j
        WHERE lower(u2.email) = src.email
      ) kv
      ORDER BY kv.key, kv.created_at DESC
    ) merged
  ), '{}'::jsonb),
  min(src.created_at)
FROM (
  SELECT lower(email) AS email, password_hash, email_verified_at, display_name, status,
         false AS is_platform_admin, created_at
  FROM users
  UNION ALL
  SELECT lower(email) AS email, password_hash, email_verified_at, display_name, status,
         true AS is_platform_admin, created_at
  FROM platform_admins
) src
GROUP BY src.email;
