-- name: ListUsers :many
-- NOTE: deliberately no WHERE tenant_id clause. RLS scopes this query. It is the
-- isolation-test fixture proving the DB backstop works when the app layer "forgets".
SELECT id, tenant_id, COALESCE(email, '')::text AS email, role, created_at
FROM users
ORDER BY created_at;

-- name: CreateUser :one
INSERT INTO users (tenant_id, email, role)
VALUES ($1, $2, $3)
RETURNING id, tenant_id, COALESCE(email, '')::text AS email, role, created_at;
