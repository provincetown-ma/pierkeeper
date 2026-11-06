-- Least privilege on towns: the server (harbor_app) sets a town's website and nothing else.
-- 0108 granted UPDATE on the whole table. Take it back and grant UPDATE on the two columns
-- that the console changes. Only /migrate (the owner) changes the name, the state and the
-- polygons.
REVOKE UPDATE ON towns FROM harbor_app;
GRANT UPDATE (website, updated_at) ON towns TO harbor_app;
