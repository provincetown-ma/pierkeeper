DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'harbor_app') THEN
        CREATE ROLE harbor_app LOGIN PASSWORD 'harbor_app_dev_pw'
            NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO harbor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO harbor_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO harbor_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO harbor_app;
-- tenants/tenant_domains are intentionally NOT row-level secured: resolution reads
-- them before any tenant context exists. harbor_app gets plain table grants above.
