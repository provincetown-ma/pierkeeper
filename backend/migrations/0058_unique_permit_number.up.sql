-- Make a permit number addressable to exactly one permit within a tenant, so the permit show
-- page can resolve /permits/{number}. permit_number is `text NOT NULL DEFAULT ''`; pending
-- permits (blank number) are exempt and may coexist, so this is a PARTIAL unique index.

-- Pre-check: refuse to proceed if any tenant already has duplicate non-blank numbers (would
-- otherwise make resolution ambiguous). Only one municipality is live; expected clean.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM permits
        WHERE permit_number <> ''
        GROUP BY tenant_id, permit_number
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'duplicate non-blank permit_number within a tenant; resolve before adding the unique index';
    END IF;
END $$;

CREATE UNIQUE INDEX permits_tenant_number_key
    ON permits (tenant_id, permit_number)
    WHERE permit_number <> '';
