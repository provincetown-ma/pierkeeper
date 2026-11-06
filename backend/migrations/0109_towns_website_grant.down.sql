-- Back to the 0108 state: UPDATE on the whole towns table.
REVOKE UPDATE (website, updated_at) ON towns FROM harbor_app;
GRANT UPDATE ON towns TO harbor_app;
