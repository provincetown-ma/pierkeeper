-- Dev seed. Run as the superuser/owner (DATABASE_URL), e.g. `make seed`.
INSERT INTO tenants (slug, name, primary_color) VALUES
  ('ptown', 'Provincetown Harbor', '#0ea5e9'),
  ('gloucester', 'Gloucester Harbor', '#16a34a')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO tenant_domains (tenant_id, hostname, is_primary)
SELECT id, 'provincetown.localhost', true FROM tenants WHERE slug='ptown'
ON CONFLICT (hostname) DO NOTHING;

INSERT INTO tenant_domains (tenant_id, hostname, is_primary)
SELECT id, 'gloucester.localhost', true FROM tenants WHERE slug='gloucester'
ON CONFLICT (hostname) DO NOTHING;
