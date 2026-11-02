-- Repair a database that skipped 0097 and 0098 (November 2, 2026). Staging applied 0099 from
-- a feature branch before 0097 and 0098 existed, so the normal Up() later skipped those two
-- lower versions: sign-in and password reset failed ("failed_login_attempts" does not exist).
-- Each statement adds only what is missing. On a complete database (production) it changes
-- nothing. The objects belong to 0097 and 0098, whose down migrations remove them.

ALTER TABLE identities
  ADD COLUMN IF NOT EXISTS failed_login_attempts integer NOT NULL DEFAULT 0 CHECK (failed_login_attempts BETWEEN 0 AND 5),
  ADD COLUMN IF NOT EXISTS login_window_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS login_locked_until timestamptz;

CREATE TABLE IF NOT EXISTS public_waitlist_settings (
 tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
 enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE public_waitlist_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public_waitlist_settings FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'public_waitlist_settings' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON public_waitlist_settings
      USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
      WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
  END IF;
END $$;

ALTER TABLE permit_applications
  ADD COLUMN IF NOT EXISTS public_waitlist_details jsonb NOT NULL DEFAULT '{"suppressed":true,"redactedFields":[]}',
  ADD COLUMN IF NOT EXISTS rejected_mooring_offers integer CHECK (rejected_mooring_offers >= 0);
ALTER TABLE permit_applications ALTER COLUMN rejected_mooring_offers SET DEFAULT 0;
