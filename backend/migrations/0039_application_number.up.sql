-- Human-readable per-tenant application reference numbers. Each application gets a
-- per-tenant monotonic sequence (NOT reset per year); displayed as "{submission_year}-{NNNN}"
-- (e.g. 2026-0001). UUID stays the routing key — this is the display number only.

ALTER TABLE permit_applications ADD COLUMN application_number integer;

-- Backfill per-tenant in submission order (created_at, id tie-break).
UPDATE permit_applications p SET application_number = sub.rn
FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY created_at, id) AS rn
      FROM permit_applications) sub
WHERE p.id = sub.id;

ALTER TABLE permit_applications ALTER COLUMN application_number SET NOT NULL;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_tenant_number_key UNIQUE (tenant_id, application_number);
