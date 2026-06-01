REVOKE ALL ON ALL TABLES IN SCHEMA public FROM harbor_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM harbor_app;
REVOKE USAGE ON SCHEMA public FROM harbor_app;
-- role left in place (cluster-global); drop manually if needed.
