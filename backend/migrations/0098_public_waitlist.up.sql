-- Publication is opt-in at the municipality and record levels. Existing data stays intact.
CREATE TABLE public_waitlist_settings (
 tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
 enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE public_waitlist_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public_waitlist_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public_waitlist_settings
 USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
 WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
ALTER TABLE permit_applications
  ADD COLUMN public_waitlist_details jsonb NOT NULL DEFAULT '{"suppressed":true,"redactedFields":[]}',
  ADD COLUMN rejected_mooring_offers integer CHECK (rejected_mooring_offers >= 0);
-- Existing historical totals remain NULL. Only newly created applications start at zero.
ALTER TABLE permit_applications ALTER COLUMN rejected_mooring_offers SET DEFAULT 0;
