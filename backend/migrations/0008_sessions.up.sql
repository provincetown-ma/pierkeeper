-- scs postgresstore schema (infrastructure table; not tenant-RLS'd — a session
-- must be looked up before any tenant context exists).
CREATE TABLE sessions (
    token  text PRIMARY KEY,
    data   bytea NOT NULL,
    expiry timestamptz NOT NULL
);
CREATE INDEX sessions_expiry_idx ON sessions (expiry);
