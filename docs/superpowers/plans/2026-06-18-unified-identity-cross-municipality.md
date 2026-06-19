# Unified Cross-Municipality Identity — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Follow @superpowers:test-driven-development for every code task (red → green → commit).

**Goal:** Replace per-municipality user accounts with one global identity that owns the credential, the super-admin capability, and globally-shared profile/vessels/insurance — so a person logs in once (at the apex they get a municipality chooser; one destination is seamless), and their data is *visible* (never copied) to each municipality they use.

**Architecture:** A new non-RLS `identities` table holds the credential + `is_platform_admin` + global `profile_values`. `users` becomes a per-municipality membership (`identity_id` FK, role). `vessels`/`insurance_policies` become global (identity-owned, no `tenant_id`, no RLS); an HM sees them only via usage-link joins rooted at their tenant. Sessions carry `identity_id`; the principal is "identity + the membership resolved for the current host." Cookies stay host-scoped; cross-host login uses a single-use, short-TTL, hashed, tenant-bound handoff token.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate), Postgres/PostGIS + RLS, OpenAPI (oapi-codegen + openapi-typescript), React + Vite + Vitest/RTL/MSW.

**Spec:** `docs/superpowers/specs/2026-06-18-unified-identity-cross-municipality-design.md`

---

## Conventions & gotchas (read before starting)

- **OpenAPI-first (#1):** change `openapi/openapi.yaml`, then `make generate` regenerates `backend/internal/api/gen.go` AND `packages/core/src/generated/schema.ts`. Never hand-edit generated files.
- **sqlc (#2):** write SQL in `backend/queries/*.sql`, add new *up* migrations to `backend/sqlc.yaml`'s explicit `schema:` list (in order), then `sqlc generate` (run via `make generate`). `*.down.sql` and GUC-only migrations are NOT listed.
- **Migrations:** next free number is **0045** (0044 is `sonar_surveys`). Each migration is `NNNN_name.up.sql` + `.down.sql`, embedded + applied by `cmd/migrate`. Every new migration gets an up→down→up reversibility test (#17). Pattern for lossy narrowing (rewrite rows before re-adding a narrower constraint): see `0042_expiration_statuses.down.sql`.
- **Store API (`internal/db/db.go`):** `store.WithTenantTx(ctx, tenantID, fn)` sets `app.current_tenant_id` (RLS path); `store.WithTx(ctx, fn)` is a plain tx, no tenant scope; `store.Queries()` is the plain pool. Identities/handoff tokens are **non-RLS** → use `Queries()`/`WithTx`.
- **RLS app role** `harbor_app` is NOBYPASSRLS. New non-RLS tables still need it GRANTed — 0005 `ALTER DEFAULT PRIVILEGES` covers tables created later, so no explicit grant needed (verify in the reversibility test by running as `harbor_app` if the test harness supports it; otherwise the e2e suite will catch a missing grant).
- **Test harness:** `cd backend && go test ./... -timeout 300s`. Integration tests use `internal/testutil` (testcontainers, or `HARBOR_TEST_DATABASE_URL`). The gate adds: cross-tenant isolation stays green; new usage-link visibility tests; migration reversibility.
- **Frontend gate:** `pnpm --filter web test` + `pnpm --filter web build`.
- **CLAUDE.md (#12):** the Auth + Multi-tenancy + Vessels + Applicant-profile sections must be updated in the SAME change (final task).
- **Verify build after generate:** `cd backend && go build ./...` and `pnpm --filter web build` catch contract drift early.

## File structure (what changes, and why)

**Migrations (new), series 0045–0051** (split per-concern so each down is shape-reversible):
`0045_identities`, `0046_users_membership`, `0047_vessels_global`, `0048_insurance_global`,
`0049_identity_tokens` (creates BOTH `auth_handoff_tokens` AND the non-RLS
`identity_auth_tokens` claim/reset table), `0050_drop_user_credentials` (drops the dead
`users` credential columns), `0051_drop_legacy_auth` (drops `platform_admins`,
`platform_auth_tokens`, and the now-unused tenant-scoped `auth_tokens`). Each has `.up.sql`
+ `.down.sql`.

**Backend Go:**
- `internal/auth/identity.go` — `Identity` struct gains `IdentityID`, `MembershipID`, `IsPlatformAdmin`; `Role` may be empty (role-less member).
- `internal/auth/session.go` — session stores `identity_id` (drop `realm`/`subject_id`/`tenant_id`).
- `internal/auth/middleware.go` — `resolvePrincipal` reworked (identity + per-host membership); guards updated.
- `internal/auth/service.go` — credential flows move to `identities`; new `LoginIdentity`, `ListMemberships`, handoff mint/consume; `Register`/`GetOrCreateUser`/`CreateTenantAdmin`/`SetPassword`/`VerifyEmail` rework to identity + membership.
- `internal/auth/handoff.go` (new) — handoff token mint/consume service logic.
- `internal/api/auth_handlers.go` — `Login`/`GetMe` reworked; `meFrom` adds `isPlatformAdmin`.
- `internal/api/auth_chooser_handlers.go` (new) — `GetMemberships`, `CreateHandoff` (strict); `handleAuthAccept` (hand-mounted redirect).
- `internal/api/public_handlers.go` (or extend existing) — `ListKnownMunicipalities`.
- `internal/api/router.go` — mount the new auth routes + `/auth/accept`.
- `queries/auth.sql`, `queries/identities.sql` (new), `queries/handoff.sql` (new), `queries/vessels.sql`, `queries/granted_permits.sql` — query reworks for the membership + usage-link reads.
- `internal/vessels/*`, `internal/profile/*`, `internal/applications/*` — repoint `user_id`→`identity_id`; HM reads become usage-scoped.
- `internal/platform/service.go` — seeds reference identities; `Create` unchanged in flow.
- `seed/seed.sql`, `seed/prod_ptown.sql` — seed `identities` + memberships.
- `internal/db/isolation_test.go` — vessels/insurance leave the tenant-scoped assertions; add usage-link tests.

**OpenAPI:** `openapi/openapi.yaml` — add `Me.isPlatformAdmin`; new `MembershipList`, `Membership`, `HandoffRequest`, `HandoffResponse`, `KnownMunicipality` schemas + `/auth/memberships`, `/auth/handoff`, `/auth/known-municipalities` operations. (`/auth/accept` is hand-mounted, NOT in the spec.)

**Web:** `web/src/pages/ChooseMunicipality.tsx` (new), `web/src/pages/Login.tsx`, `web/src/auth/AuthProvider.tsx`, `web/src/App.tsx` (apex `Root`), `internal/webui` `routeTable` (chooser title). Account pages need no UX change (already "mine").

---

# PHASE A — Schema & migrations

Goal: land the identity/membership/global-data schema with full backfill, regenerate sqlc, and keep the **FULL** test suite (`go test ./...`) green at every step. Per the PHASING PRINCIPLE below, Phase A is **strictly additive** — it adds nullable columns + backfill + new tables only. No NOT NULL, no UNIQUE, no column drops, no RLS changes here: every enforcement/destructive change is deferred to the migration that lands together with its code rework (`users` → migration 0050 in Phase B; vessels/insurance → migration 0052 in Phase C). This keeps existing INSERTs working and the generated sqlc structs stable, so nothing breaks at runtime or compile-time during Phase A.

### Task A1: Migration 0045 — create `identities` (additive) ✅ DONE

**Files:**
- Create: `backend/migrations/0045_identities.up.sql`, `backend/migrations/0045_identities.down.sql`
- Modify: `backend/sqlc.yaml` (add `0045_identities.up.sql` to `schema:` after `0044_sonar_surveys.up.sql`)
- Test: `backend/internal/db/migrate_identity_test.go`

- [ ] **Step 1: Write the up migration**

```sql
-- 0045_identities.up.sql
-- The global identity: one account per email across the whole platform. Owns the
-- credential, the super-admin capability, and the global applicant-profile values.
-- NOT tenant-scoped, NO RLS (cross-tenant by nature, like the former platform_admins).
CREATE TABLE identities (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email             text NOT NULL UNIQUE,           -- lowercased; the one global credential key
  password_hash     text,                           -- nullable => unclaimed (argon2id)
  email_verified_at timestamptz,
  display_name      text,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated')),
  is_platform_admin boolean NOT NULL DEFAULT false, -- folds super-admin
  profile_values    jsonb NOT NULL DEFAULT '{}',    -- global applicant-profile answers, keyed by field_key
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Backfill identities by collapsing on lowercased email across users + platform_admins.
-- Most-recent source by created_at wins for the credential + display_name + verification.
-- profile_values merged most-recent-wins per key; is_platform_admin if any platform_admin.
-- (Done in a DO block so we can pick the most-recent row per email deterministically.)
INSERT INTO identities (email, password_hash, email_verified_at, display_name, status, is_platform_admin, profile_values, created_at)
SELECT
  src.email,
  (array_agg(src.password_hash    ORDER BY src.created_at DESC))[1],
  (array_agg(src.email_verified_at ORDER BY src.created_at DESC))[1],
  (array_agg(src.display_name     ORDER BY src.created_at DESC))[1],
  CASE WHEN bool_or(src.status = 'active') THEN 'active' ELSE 'deactivated' END,
  bool_or(src.is_platform_admin),
  -- merge profile_values most-recent-wins per key: fold oldest→newest so newer overwrites.
  COALESCE((
    SELECT jsonb_object_agg(k, v)
    FROM (
      SELECT DISTINCT ON (kv.key) kv.key AS k, kv.value AS v
      FROM (
        SELECT u2.created_at, j.key, j.value
        FROM users u2, jsonb_each(u2.profile_values) j
        WHERE lower(u2.email) = src.email
      ) kv
      ORDER BY kv.key, kv.created_at DESC
    ) merged
  ), '{}'::jsonb),
  min(src.created_at)
FROM (
  SELECT lower(email) AS email, password_hash, email_verified_at, display_name, status,
         false AS is_platform_admin, created_at
  FROM users
  UNION ALL
  SELECT lower(email) AS email, password_hash, email_verified_at, display_name, status,
         true AS is_platform_admin, created_at
  FROM platform_admins
) src
GROUP BY src.email;
```

> Note: the `profile_values` merge subquery references `users.profile_values` directly (added in 0038). If a `platform_admin` has no profile, it contributes nothing — correct. The CHECK/UNIQUE give us the global guard.

- [ ] **Step 2: Write the down migration**

```sql
-- 0045_identities.down.sql
-- Shape-reversible only: the email-collapse is lossy (cannot un-merge). Drops the table.
DROP TABLE IF EXISTS identities;
```

- [ ] **Step 3: Add to sqlc schema list**

In `backend/sqlc.yaml`, add after the `0044_sonar_surveys.up.sql` line:
```yaml
      - "migrations/0045_identities.up.sql"
```

- [ ] **Step 4: Write the reversibility + backfill test (NO skip — this is the gate for the lossiest SQL in the plan)**

The collapse backfill (lossy email-merge + the `DISTINCT ON` profile_values fold) is the most correctness-critical SQL here, so its test must be concrete. Because `db.RunMigrations` runs the 0045 backfill on an *empty* DB, drive the assertion by **applying migrations through 0044, seeding raw rows, then applying 0045 alone**. First read `internal/db/migrate_expiration_test.go` to copy the project's exact stepped-migrate + up→down→up reversibility helpers (do not invent new ones); the test below shows the required fixtures + assertions to fill into that pattern.

```go
// backend/internal/db/migrate_identity_test.go
package db_test

// TestMigration0045CollapsesIdentities seeds two same-email users across two tenants with
// different created_at + password_hash, plus a platform_admin with the same email, then
// applies 0045 and asserts ONE identity row with most-recent-password-wins, is_platform_admin
// true, and a merged profile (most-recent wins per key). Structural up→down→up is a second
// assertion (mirror migrate_expiration_test.go's reversibility helper).
//
// Fixtures to seed via superPool BEFORE applying 0045 (schema at 0044):
//   tenants A (older) and B (newer)
//   users:  (A, 'sam@x.io', pw='HASH_OLD', display='Sam Old',  profile='{"phone":"111","full_name":"Sam"}', created_at=T1)
//           (B, 'sam@x.io', pw='HASH_NEW', display='Sam New',  profile='{"phone":"222"}',                 created_at=T2>T1)
//   platform_admins: ('sam@x.io', pw='HASH_PA', created_at=T0<T1)   // not most-recent, but flips is_platform_admin
//
// After applying 0045, assert exactly one identities row WHERE email='sam@x.io' with:
//   password_hash      == 'HASH_NEW'        (most-recent source by created_at = the B user)
//   display_name       == 'Sam New'
//   is_platform_admin  == true              (a platform_admin shares the email)
//   status             == 'active'
//   profile_values->>'phone'     == '222'   (B is newer → wins the conflicting key)
//   profile_values->>'full_name' == 'Sam'   (only A had it → preserved)
//
// Then: down 0045 drops the table cleanly; up 0045 again is idempotent on the same fixtures
// (re-run produces the same single row — guard the INSERT or assert no duplicate-email error,
// noting RunMigrations never re-runs an applied migration; the up→down→up helper covers this).
```

> If `migrate_expiration_test.go` applies *all* migrations rather than stepping, add a minimal test-only stepped-apply helper in the same file (apply files `0001..0044`, seed, then apply `0045`), reusing `db.RunMigrations`'s migrate source. The assertions above are mandatory; do not commit a skip.

- [ ] **Step 5: Run + commit**

```bash
cd backend && go test ./internal/db/ -run TestMigration0045 -timeout 300s
git add backend/migrations/0045_* backend/sqlc.yaml backend/internal/db/migrate_identity_test.go
git commit -m "feat(auth): migration 0045 — global identities table + email-collapse backfill"
```

> **PHASING PRINCIPLE (revised during execution — read this).** Phase A must keep the FULL
> test suite green (`go test ./...`), not just the migration package. A migration that either
> (a) makes an existing column NOT NULL while current INSERT sites don't supply it, or
> (b) drops a column the generated sqlc code + Go still reference, breaks runtime/compile
> until the corresponding code rework. So **Phase A is strictly ADDITIVE**: add nullable
> columns + backfill only. Every *enforcement* (NOT NULL, UNIQUE) and every *destructive drop*
> (tenant_id/user_id, RLS) is deferred to the migration that lands **together with its code
> rework** — `users` enforcement → migration 0050 (Phase B, after `CreateUser` is reworked);
> vessels/insurance drops → migration 0052 (Phase C, with the vessel/insurance query+service
> rework). This was learned from A2/A3 and is the rule for the rest of the plan.

### Task A2: Migration 0046 — `users` → membership (ADDITIVE: nullable `identity_id` + backfill) ✅ DONE

**Files:** `backend/migrations/0046_users_membership.up/down.sql`; `backend/sqlc.yaml`; test in `migrate_identity_test.go`.

- [x] **Step 1: Up migration (ADDITIVE only — NOT NULL + UNIQUE deferred to migration 0050)**

```sql
-- 0046_users_membership.up.sql
-- users becomes a per-municipality MEMBERSHIP that links to a global identity.
-- ADD the nullable identity_id + backfill ONLY. NOT NULL + UNIQUE(tenant_id, identity_id)
-- are enforced in migration 0050 (Phase B, once CreateUser supplies identity_id) — kept
-- nullable here so existing INSERTs keep working and the FULL suite stays green. The dead
-- credential/profile columns (password_hash, email_verified_at, display_name, profile_values)
-- are dropped in 0050 too. email stays, denormalized.
ALTER TABLE users ADD COLUMN identity_id uuid REFERENCES identities(id);

UPDATE users u SET identity_id = i.id
FROM identities i WHERE i.email = lower(u.email);
```

- [x] **Step 2: Down migration** — `ALTER TABLE users DROP COLUMN IF EXISTS identity_id;`
- [x] **Step 3: sqlc list** — `migrations/0046_users_membership.up.sql` added after 0045.
- [x] **Step 4: Test** — `TestMigration0046UsersMembership`: identity_id added + backfilled (every row matches its email's identity; same-email cross-tenant users share one identity_id; column nullable); up→down→up clean. FULL `go test ./...` green.
- [x] **Step 5: Commit** `feat(auth): migration 0046 — users.identity_id membership link + backfill (nullable; NOT NULL/UNIQUE deferred to Phase B)` (commit 2f4e289).

### Task A3: Migration 0047 — `vessels` ADDITIVE prep (add `identity_id` + denorm type; NO drops) ✅ DONE

**Files:** `backend/migrations/0047_vessels_global.up/down.sql`; `backend/sqlc.yaml`; test.

ADDITIVE ONLY (per the phasing principle): add the new columns + backfill. `tenant_id`/`user_id`
stay, RLS stays, `identity_id` stays nullable — so vessels remains tenant-scoped and the current
`internal/vessels` code + gen queries keep compiling and running. The destructive part (drop
`tenant_id`/`user_id`, drop RLS, `identity_id` NOT NULL) moves to **migration 0052 in Phase C**,
landing together with the vessel query/service rework (Task C1) so build + the full suite stay green.

- [ ] **Step 1: Up migration**

```sql
-- 0047_vessels_global.up.sql
-- ADDITIVE prep for global vessels: add the identity owner + denormalized type name/slug
-- (so any HM can later display the type without a cross-tenant catalog read), and backfill.
-- vessel_type_id is retained (origin type, for the owner's edit/smart-form schema rendering).
-- tenant_id/user_id/RLS are intentionally LEFT IN PLACE — dropped in migration 0052 (Phase C)
-- alongside the vessel code rework, so the additive phase keeps the full suite green.
ALTER TABLE vessels ADD COLUMN identity_id uuid REFERENCES identities(id);
ALTER TABLE vessels ADD COLUMN vessel_type_name text NOT NULL DEFAULT '';
ALTER TABLE vessels ADD COLUMN vessel_type_slug text NOT NULL DEFAULT '';

-- Backfill identity_id from the owning membership's identity (user_id still present).
UPDATE vessels v SET identity_id = u.identity_id
FROM users u WHERE u.id = v.user_id;

-- Backfill denormalized type name/slug from the (still tenant-scoped) catalog.
UPDATE vessels v SET vessel_type_name = vt.name, vessel_type_slug = vt.slug
FROM vessel_types vt WHERE vt.id = v.vessel_type_id;
```

> `identity_id` is left NULLABLE here (any vessel created during the additive window via the
> unchanged `CreateVessel` will have NULL identity_id; migration 0052 backfills NULLs from
> `user_id` then sets NOT NULL, after C1 reworks `CreateVessel` to supply it).

- [ ] **Step 2: Down migration (drop the added columns)**

```sql
-- 0047_vessels_global.down.sql — drop only the additive columns (tenant_id/user_id/RLS were
-- never touched in the up; they're handled in 0052).
ALTER TABLE vessels DROP COLUMN IF EXISTS vessel_type_slug;
ALTER TABLE vessels DROP COLUMN IF EXISTS vessel_type_name;
ALTER TABLE vessels DROP COLUMN IF EXISTS identity_id;
```

- [ ] **Step 3: sqlc list** — add `0047_vessels_global.up.sql`.
- [ ] **Step 4: Test** — structural up→down→up; after up, a seeded vessel has `identity_id` backfilled (matching its old `user_id`'s identity) + `vessel_type_name`/`vessel_type_slug` matching its catalog row; `tenant_id`/`user_id` STILL present (not dropped here). Run the FULL `go test ./...` after — must stay green (vessels code unchanged).
- [ ] **Step 5: Commit** `feat(vessels): migration 0047 — additive prep for global vessels (identity_id + denorm type)`

### Task A4: Migration 0048 — `insurance_policies` ADDITIVE prep (add `identity_id`; NO drops) ✅ DONE

Mirror Task A3, additive only: `ALTER TABLE insurance_policies ADD COLUMN identity_id uuid REFERENCES identities(id);` then backfill `UPDATE insurance_policies ip SET identity_id = u.identity_id FROM users u WHERE u.id = ip.user_id;`. `tenant_id`/`user_id`/RLS stay (dropped in 0052, Phase C). No denormalized columns needed. Down: `ALTER TABLE insurance_policies DROP COLUMN IF EXISTS identity_id;`.

- [ ] up/down + sqlc list (`0048_insurance_global.up.sql`) + reversibility test (identity_id backfilled from user_id; tenant_id still present) + FULL `go test ./...` green + commit `feat(vessels): migration 0048 — additive prep for global insurance (identity_id)`.

### Task A5: Migration 0049 — `auth_handoff_tokens` + `identity_auth_tokens` ✅ DONE

**Files:** `backend/migrations/0049_identity_tokens.up/down.sql`; `backend/sqlc.yaml`; test.

This migration creates BOTH token tables, and both are **non-RLS** by design. The legacy
`auth_tokens` table (0009) is RLS-forced with `tenant_id NOT NULL`, so it CANNOT serve an
**identity-wide** claim/reset link (one claim must cover all municipalities and be consumable
at the apex, per spec §7). So we add a dedicated **non-RLS `identity_auth_tokens`** table
keyed by `identity_id`; the legacy `auth_tokens`/`platform_auth_tokens` are dropped in 0051.

- [ ] **Step 1: Up**

```sql
-- 0049_identity_tokens.up.sql
-- One-time, short-TTL, hashed tokens that hand a logged-in identity from the apex to a
-- tenant host (cookies are host-scoped, so a fresh host session is minted on arrival).
-- NOT RLS (created at apex, consumed at a tenant host — cross-tenant by nature).
CREATE TABLE auth_handoff_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash  text NOT NULL UNIQUE,
  identity_id uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_handoff_tokens_identity_idx ON auth_handoff_tokens (identity_id);

-- Identity-wide claim/email-verification/password-reset tokens. NOT RLS: a claim link must
-- work apex-wide (one claim covers every municipality), unlike the legacy tenant-scoped
-- auth_tokens. kind ∈ {set_password, email_verification}. Hashed at rest (#16).
CREATE TABLE identity_auth_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('set_password','email_verification')),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_auth_tokens_identity_idx ON identity_auth_tokens (identity_id);
```

- [ ] **Step 2: Down** — `DROP TABLE IF EXISTS identity_auth_tokens; DROP TABLE IF EXISTS auth_handoff_tokens;`
- [ ] **Step 3: sqlc list** — add `0049_identity_tokens.up.sql`.
- [ ] **Step 4: Test** — structural reversibility (both tables created/dropped).
- [ ] **Step 5: Commit** `feat(auth): migration 0049 — handoff + identity-wide auth tokens`

### Task A6: Run all migrations + sqlc generate; verify build + FULL suite green ✅ DONE — Phase A complete

- [ ] **Step 1:** `cd backend && make generate` (regenerates `internal/db/gen/*` + `internal/api/gen.go` + TS). Phase A is ADDITIVE only: `gen` now has the nullable `identity_id` on users/vessels/insurance + the new identities/handoff/identity-token models, and ALL the old columns (`tenant_id`/`user_id`/credential cols) are STILL present. So existing Go + gen structs are unaffected — the app compiles unchanged.
- [ ] **Step 2:** `go build ./...` — expect success (additive only; no columns dropped, no NOT NULL added).
- [ ] **Step 3:** `go test ./... -timeout 600s` — the **FULL** suite stays green (vessels/insurance still tenant-scoped with RLS + tenant_id/user_id; the isolation test is unchanged and passes; user/vessel INSERTs still work because nothing was dropped or made NOT NULL).
- [ ] **Step 4:** Commit any regen: `git commit -am "chore(gen): regenerate sqlc/gen + TS after additive identity schema"`

### Task A7: (REMOVED — moved to Phase C)

The isolation-test update for global vessels/insurance is deferred to Phase C (Task C-iso),
because vessels/insurance only become global (lose `tenant_id`/RLS) in **migration 0052**,
which lands with the Phase-C code rework. During Phase A they remain tenant-scoped, so
`isolation_test.go` stays unchanged and green. No work in Phase A.

---

# PHASE B — Auth & principal rework (backend)

Goal: authenticate the global credential at any host; principal = identity + per-host membership; fold super-admin; land the destructive column drops. **TDD: write/adjust the auth e2e + unit tests first.**

> **EXECUTION STATUS (Phase B COMPLETE except the deliberately-deferred destructive drops — read before continuing).**
> - **DONE (committed, FULL `go test ./...` + web build/test gates green):** B1 (identity queries),
>   B2 (Identity struct + session keyed on `identity_id`), B3 (`resolvePrincipal` + guards
>   `IsAdminHere`/`IsPlatformAdmin`), B4 (LoginIdentity, GetOrCreateMembership,
>   Register/CreateTenantAdmin → identity+membership, identity-wide tokens, `handoff.go`
>   MintHandoff/ConsumeHandoff, `Resolve`), B5 (Login/GetMe/token-handler rework + `Me.isPlatformAdmin`,
>   AND the apex **chooser/handoff/accept endpoints**: `GET /auth/memberships`, `POST /auth/handoff`,
>   `GET /auth/known-municipalities`, hand-mounted `GET /auth/accept` + OpenAPI schemas + router),
>   B6 (auth unit + e2e reworked to the unified model + `TestAuthChooserAndHandoff`). Handlers
>   repointed (tenant acting → `MembershipID`, platform actor → `IdentityID`). Seamless apply
>   (`applications.Submit`) mints a global identity + membership.
> - **Migration numbering changed during execution (TWO inserted migrations):** **0050 =
>   `audit_actor_identity`** (repoints `platform_audit_log.actor_admin_id` FK → `identities`); **0051 =
>   `identity_memberships_fn`** (a SECURITY DEFINER `identity_memberships(uuid)` function — the
>   cross-tenant membership read can't run as the NOBYPASSRLS app role on `users` [FORCE RLS], and the
>   policy even errors casting the empty `app.current_tenant_id` GUC; the definer fn bypasses RLS but
>   returns only the passed identity's rows. `Service.ListMemberships` is hand-written pgx — sqlc can't
>   infer a RETURNS TABLE fn's columns). So the plan's later destructive migrations RENUMBER:
>   users-finalize → **0052**, drop-legacy-auth → **0053**, vessels/insurance global (Phase C) → **0054**.
> - **B6 seed note:** `backend/seed/{seed,prod_ptown}.sql` seed NO auth accounts (no `users`/
>   `platform_admins` with passwords — login is bootstrapped manually per CLAUDE.md), so there was
>   nothing to convert. The CLAUDE.md bootstrap note (INSERT platform_admins → /reset) is now stale and
>   is updated in Phase E (an `identities` row with `is_platform_admin=true` → /reset).
> - **B-final — PARTLY DONE:** **migration 0052 = `drop_legacy_auth`** (DONE) dropped the fully-dead
>   `platform_admins` + `auth_tokens` + `platform_auth_tokens` and removed their sqlc queries.
>   **STILL TODO:** the `users` finalize (identity_id NOT NULL + UNIQUE(tenant_id, identity_id) + drop
>   dead credential cols) — DEFERRED because (a) NOT NULL would churn ~14 test fixtures that insert
>   `users` without identity_id, and (b) `email_verified_at` is still read by admin/detail handlers that
>   only repoint to identities in Phase C. Bundle it with Phase C (migration **0053**).
> - **Phase D — DONE (out of plan order, ahead of C; D is independent of C):** web AuthProvider gains
>   `Me.isPlatformAdmin` + `fetchMemberships`/`handoff`; new **ChooseMunicipality** page at the apex `/`
>   (cards + seamless single-destination handoff + zero-destination directory); Login handles
>   `?handoff=invalid`. Note: the handoff redirect targets **`/api/v1/auth/accept`** (the endpoint is
>   mounted under the `/api/v1` group), with the current port preserved so dev `*.localhost:5173` works.
>   MSW+RTL test green; web build + 177 tests green.
> - **Phase C — DONE (vessels + insurance global; committed, full backend + web gates green).**
>   **Migration 0053** drops `tenant_id`/`user_id`/RLS on `vessels` + `insurance_policies`, sets
>   `identity_id` NOT NULL, and renames `vessels.tenant_id`→**`origin_tenant_id`** (the catalog whose
>   schema validates an owner edit — NOT an isolation column; lets a boater edit from any host).
>   Self-service is identity-keyed (reads use the denorm `vessel_type_name/slug`, no RLS join); HM
>   reads are **usage-link rooted** (`ListVesselsUsedAtTenant`/`…ForIdentity` + the insurance variant,
>   rooted in the RLS-scoped `permit_applications`/`permits`) — no `tenant_id` backstop. Apply +
>   `/moorings/validate` resolve the chosen vessel by the acting identity (`AuthedIdentityID`). The
>   usage-link gate is proven in `internal/vessels/service_test.go` (no-usage→invisible) +
>   `internal/api/admin_vessels_e2e_test.go` (seed a usage link → visible). `GetVessel` unknown→403
>   (no existence leak across municipalities).
> - **Phase E — partly done:** CLAUDE.md Auth + Multi-tenancy + Vessels + bootstrap sections updated.
> - **profile-global — DONE.** Profile values are global on `identities.profile_values` (keyed by
>   field_key); the per-tenant `profile_fields` schema renders against them. `profile.Service` +
>   `applications.Submit` + conditional-grant/waitlist/detail reads key by identity; admin paths
>   resolve membership→identity; full_name → `identities.display_name`. Conditional-clear stays
>   tenant-scoped. **Apply AUTO-JOINS** a logged-in identity at a new municipality (creates the
>   membership, reuses identity/vessel/profile — no duplicate account, no re-entry). Proven by
>   `cross_municipality_apply_e2e_test.go`.
> - **users-finalize — DONE (migration 0054).** `users.identity_id` NOT NULL + UNIQUE(tenant_id,
>   identity_id); dropped `password_hash/email_verified_at/display_name/profile_values`. The admin
>   user reads + holder/owner/applicant/actor name reads join `identities`; dead user queries removed;
>   test fixtures seed an identity + membership (pre-0045 stepped migration tests keep the plain
>   insert). Reversibility test added.
> - **Phase E — DONE.** CLAUDE.md (Auth + Multi-tenancy + Vessels + Applicant-profile + bootstrap)
>   and README updated. Full backend `go test ./...` + `pnpm --filter web test`/`build` green.
>
> **THE UNIFIED CROSS-MUNICIPALITY IDENTITY IS COMPLETE: one user, joins many municipalities, never
> duplicates data.** Migration series 0045–0054. Remaining is operational (deploy + branch cleanup).

### Task B1: Identity queries (`queries/identities.sql`)

**Files:** Create `backend/queries/identities.sql`; then `make generate`.

- [ ] **Step 1: Write queries**

```sql
-- queries/identities.sql — global identity (non-RLS; run via store.Queries()/WithTx).

-- name: GetIdentityByEmail :one
SELECT id, email, password_hash, email_verified_at, display_name, status, is_platform_admin
FROM identities WHERE email = $1;

-- name: GetIdentityByID :one
SELECT id, email, password_hash, email_verified_at, display_name, status, is_platform_admin
FROM identities WHERE id = $1;

-- name: CreateIdentity :one
INSERT INTO identities (email, password_hash, display_name)
VALUES ($1, $2, $3)
RETURNING id, email, password_hash, email_verified_at, display_name, status, is_platform_admin;

-- name: SetIdentityPassword :exec
UPDATE identities SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now())
WHERE id = $1;

-- name: SetIdentityVerified :exec
UPDATE identities SET email_verified_at = now() WHERE id = $1;

-- name: SetIdentityDisplayName :exec
UPDATE identities SET display_name = $2 WHERE id = $1;

-- name: GetIdentityProfileValues :one
SELECT profile_values FROM identities WHERE id = $1;

-- name: UpdateIdentityProfileValues :exec
UPDATE identities SET profile_values = $2 WHERE id = $1;

-- name: ListMembershipsForIdentity :many
-- All NAVIGABLE tenant memberships for a global identity (tenant name/slug + primary host),
-- for the apex chooser. Non-RLS (cross-tenant) — run via store.Queries(). A tenant with NO
-- primary domain is EXCLUDED (the inner join on the primary domain drops it) — the chooser
-- can't hand off to a hostless tenant, so it must not appear as a navigable card.
SELECT u.tenant_id, t.slug, t.name, u.role, d.hostname AS host
FROM users u
JOIN tenants t ON t.id = u.tenant_id
JOIN tenant_domains d ON d.tenant_id = t.id AND d.is_primary
WHERE u.identity_id = $1 AND u.status = 'active'
ORDER BY t.name;

-- name: GetMembership :one
-- The membership (if any) for an identity at a tenant. Runs inside WithTenantTx (RLS) OR
-- non-RLS by passing tenant_id; here keep it RLS-friendly by filtering on tenant_id too.
SELECT id, tenant_id, identity_id, email, role, status
FROM users WHERE identity_id = $1 AND tenant_id = $2;
```

> `holder_user_id` on `permits` and `owner_user_id` on `moorings` currently reference `users.id` (a membership). They STAY membership-referenced (a permit/mooring belongs to a person *at a tenant* = their membership). **Decision: permits/moorings stay membership-keyed; only credential + vessels + insurance + profile go global.** The existing `ClearConditionalForHolder(membershipID)` stays as-is. A separate identity-wide clear (`ClearConditionalForIdentity`, needed because profile completion is now global) is defined ONCE in Task C2 Step 4 — not here.

- [ ] **Step 2:** `make generate`; `go build ./...`.
- [ ] **Step 3: Commit** `feat(auth): identity queries`

### Task B2: `Identity` struct + session store rework

**Files:** `internal/auth/identity.go`, `internal/auth/session.go`

- [ ] **Step 1: Rework `Identity`** (identity.go)

```go
type Identity struct {
	IdentityID      uuid.UUID // identities.id — always present
	Email           string
	DisplayName     string
	EmailVerified   bool
	IsPlatformAdmin bool

	// Per-host membership context (zero if apex or role-less visitor):
	TenantID     uuid.UUID
	MembershipID uuid.UUID // users.id at this tenant (zero if none)
	Role         string    // "admin" | "user" | "" (role-less)
}

// IsAdminHere reports a tenant admin at the current host OR a platform super-admin.
func (i *Identity) IsAdminHere() bool { return i.Role == RoleAdmin || i.IsPlatformAdmin }
```

> Keep `Realm`/`RoleSuperAdmin` constants if other code references them, but prefer `IsPlatformAdmin`. Grep for `.Realm` / `.SubjectID` usages and migrate them (handlers that did `id.SubjectID` for the acting user now use `id.MembershipID` in a tenant context, or `id.IdentityID` for global data).

- [ ] **Step 2: Session store** (session.go) — store only `identity_id` + csrf:

```go
const (
	sessIdentity = "identity_id"
	sessCSRF     = "csrf"
)

func PutSession(ctx context.Context, m *scs.SessionManager, identityID uuid.UUID) {
	m.Put(ctx, sessIdentity, identityID.String())
}
```

Update `InvalidateSessions` to compare `sessIdentity`. Remove `sessRealm/sessSubject/sessTenant`.

- [ ] **Step 3:** `go build ./...` will fail in callers — that's expected; fix in B3/B4. Commit after B3 compiles. (Or stage and keep going.)

### Task B3: `resolvePrincipal` + guards rework

**Files:** `internal/auth/middleware.go`

- [ ] **Step 1: Write the failing middleware test first** (`internal/auth/middleware_test.go` or extend the auth e2e). Assert: a session with `identity_id` of a person who is a member (role=user) at host A yields `Role=user`; the SAME session at host B (no membership) yields `Role=""` but still authenticated (`IdentityFrom` ok); an `is_platform_admin` identity at the apex yields `IsPlatformAdmin=true`.

- [ ] **Step 2: Implement**

```go
func resolvePrincipal(ctx context.Context, store *db.Store, sessions *scs.SessionManager) *Identity {
	identityID, err := uuid.Parse(sessions.GetString(ctx, sessIdentity))
	if err != nil {
		return nil
	}
	ident, err := store.Queries().GetIdentityByID(ctx, identityID)
	if err != nil || ident.Status != "active" {
		return nil
	}
	id := &Identity{
		IdentityID: ident.ID, Email: ident.Email, DisplayName: deref(ident.DisplayName),
		EmailVerified: ident.EmailVerifiedAt.Valid, IsPlatformAdmin: ident.IsPlatformAdmin,
	}
	if tenant, ok := tenancy.FromContext(ctx); ok {
		// Resolve the membership for THIS host (RLS-scoped). Absent => role-less visitor.
		_ = store.WithTenantTx(ctx, tenant.ID, func(q *gen.Queries) error {
			m, e := q.GetMembership(ctx, gen.GetMembershipParams{IdentityID: identityID, TenantID: tenant.ID})
			if e == nil && m.Status == "active" {
				id.TenantID = tenant.ID
				id.MembershipID = m.ID
				id.Role = m.Role
			}
			return nil
		})
	}
	return id
}
```

- [ ] **Step 3: Guards**

```go
func RequireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, ok := IdentityFrom(r.Context())
		if !ok { http.Error(w, "authentication required", http.StatusUnauthorized); return }
		if !id.IsAdminHere() { http.Error(w, "forbidden", http.StatusForbidden); return }
		next.ServeHTTP(w, r)
	})
}

func RequireSuperAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, ok := IdentityFrom(r.Context())
		if !ok { http.Error(w, "authentication required", http.StatusUnauthorized); return }
		if !id.IsPlatformAdmin { http.Error(w, "forbidden", http.StatusForbidden); return }
		next.ServeHTTP(w, r)
	})
}
```

`RequireAuth` unchanged. **Security note:** `RequireAdmin` at the apex now passes for a super-admin (correct — they manage the console). A role-less tenant visitor hitting an admin route gets 403.

- [ ] **Step 4:** Run the middleware test → green. Commit (with B2) `feat(auth): principal = identity + per-host membership; fold super-admin`.

### Task B4: Auth service credential flows → identities

**Files:** `internal/auth/service.go`, `internal/auth/handoff.go` (new), `queries/auth.sql`, `queries/handoff.sql` (new)

- [ ] **Step 1: `LoginIdentity`** (replaces `Login`/`LoginPlatform`):

```go
// LoginIdentity authenticates the global credential (any host). Returns the identity id.
func (s *Service) LoginIdentity(ctx context.Context, email, password string) (uuid.UUID, error) {
	i, err := s.store.Queries().GetIdentityByEmail(ctx, strings.ToLower(email))
	if errors.Is(err, pgx.ErrNoRows) { return uuid.Nil, ErrInvalidCredentials }
	if err != nil { return uuid.Nil, err }
	if i.Status != "active" { return uuid.Nil, ErrDeactivated }
	ok, err := Verify(password, deref(i.PasswordHash))
	if err != nil { return uuid.Nil, err }
	if !ok { return uuid.Nil, ErrInvalidCredentials }
	return i.ID, nil
}
```

- [ ] **Step 2: Rework `GetOrCreateUser` → `GetOrCreateMembership`** — ensure a global identity exists for the email (CreateIdentity if missing), then ensure a `users` membership for `(identity, tenant)`:

```go
// GetOrCreateMembership returns the membership user-id for (email, tenant), minting an
// unclaimed global identity and/or membership as needed. Used by seamless apply.
func (s *Service) GetOrCreateMembership(ctx context.Context, tenantID uuid.UUID, email, displayName string) (uuid.UUID, error) {
	email = strings.ToLower(email)
	var membershipID uuid.UUID
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		i, e := q.GetIdentityByEmail(ctx, email)
		var identityID uuid.UUID
		if errors.Is(e, pgx.ErrNoRows) {
			created, ce := q.CreateIdentity(ctx, gen.CreateIdentityParams{Email: email, PasswordHash: nil, DisplayName: ptrOrNil(displayName)})
			if ce != nil { return ce }
			identityID = created.ID
		} else if e != nil { return e } else { identityID = i.ID }
		// Membership (RLS-relevant table, but we're in a plain tx; set tenant scope explicitly).
		// IMPORTANT: creating a users row writes a tenant-scoped table. Do it under tenant scope.
		return nil // see note
	})
	_ = err
	return membershipID, nil // placeholder — see implementation note
}
```

> **Implementation note (important):** `users` is RLS-forced, so the membership insert MUST run inside `WithTenantTx(tenantID)`. But `identities` is non-RLS. Two clean options: (a) split into two txs — `WithTx` for the identity upsert, then `WithTenantTx` for the membership upsert; accept the tiny non-atomic window (an orphan identity with no membership is harmless). (b) Within `WithTenantTx`, the `set_config('app.current_tenant_id')` only gates RLS tables; the non-RLS `identities` queries still work in the same tx. **Prefer (b):** do everything in one `WithTenantTx(tenantID)` — the identity upsert + the membership upsert — since the gen queries for identities don't depend on the tenant GUC. Add to `queries/auth.sql`:

```sql
-- name: CreateMembership :one
INSERT INTO users (tenant_id, identity_id, email, role, status)
VALUES ($1, $2, $3, $4, 'active')
RETURNING id, tenant_id, identity_id, email, role, status;
```

(plus the `GetMembership` query already defined in `queries/identities.sql`, Task B1). This keeps the upsert atomic — note the `email` column stays on `users`, denormalized from the identity. Role defaults to `'user'` for seamless apply; `CreateTenantAdmin` passes `'admin'`.

Rewrite `GetOrCreateMembership` using option (b). Update `Register`, `CreateTenantAdmin` similarly (they create a membership + issue a claim token against the identity).

**Token flow → identity-keyed (resolved):** the claim/reset/verify flow moves to the new non-RLS **`identity_auth_tokens`** table (created in migration 0049, Task A5) — NOT the legacy tenant-scoped `auth_tokens`, which can't serve an apex-wide claim. Add to `queries/identities.sql`:

```sql
-- name: InsertIdentityAuthToken :exec
INSERT INTO identity_auth_tokens (identity_id, kind, token_hash, expires_at)
VALUES ($1, $2, $3, $4);

-- name: ConsumeIdentityAuthToken :one
UPDATE identity_auth_tokens SET consumed_at = now()
WHERE token_hash = $1 AND kind = $2 AND consumed_at IS NULL AND expires_at > now()
RETURNING identity_id;
```

Rework `issueToken` → `issueIdentityToken(ctx, q, identityID, kind)` (insert into `identity_auth_tokens`, return the raw token), all running via `store.Queries()`/`WithTx` (non-RLS). `SetPassword`/`VerifyEmail`/`RequestSetPassword`/`ResendVerification` consume identity tokens and act on `identities` (one set covers all municipalities). The legacy tenant-scoped `auth_tokens` + `platform_auth_tokens` are unused after this and dropped in migration 0051 (Task B-final). Email links keep the same `/set-password`/`/verify-email` paths; the host for branding is the request host (apex brand at the apex, tenant brand at a tenant host) via the existing `email()`/`brandForHost` helpers.

- [ ] **Step 3: `SetPassword`/`VerifyEmail`** — consume an identity-keyed token, set `identities.password_hash`/`email_verified_at`, invalidate the identity's sessions. Remove the platform variants (folded). One claim covers all municipalities.

- [ ] **Step 4: Handoff service** (`internal/auth/handoff.go`):

```go
package auth

import (
	"context"; "errors"; "time"
	"github.com/google/uuid"; "github.com/jackc/pgx/v5"; "github.com/jackc/pgx/v5/pgtype"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

const handoffTTL = 60 * time.Second

// MintHandoff creates a one-time token for (identity, tenant) IFF the identity has a
// membership there. Returns the raw token (the caller redirects to the tenant host).
func (s *Service) MintHandoff(ctx context.Context, identityID, tenantID uuid.UUID) (string, error) {
	// Verify membership exists (RLS-scoped).
	var ok bool
	if e := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		_, err := q.GetMembership(ctx, gen.GetMembershipParams{IdentityID: identityID, TenantID: tenantID})
		ok = err == nil
		if errors.Is(err, pgx.ErrNoRows) { return nil }
		return err
	}); e != nil { return "", e }
	if !ok { return "", ErrInvalidCredentials } // no membership -> refuse
	raw, err := NewToken()
	if err != nil { return "", err }
	err = s.store.Queries().InsertHandoffToken(ctx, gen.InsertHandoffTokenParams{
		TokenHash: HashToken(raw), IdentityID: identityID, TenantID: tenantID,
		ExpiresAt: pgtype.Timestamptz{Time: s.now().Add(handoffTTL), Valid: true},
	})
	if err != nil { return "", err }
	return raw, nil
}

// ConsumeHandoff validates + single-uses a handoff token, returning the identity id IFF
// the token's tenant matches expectedTenant (the resolved host's tenant).
func (s *Service) ConsumeHandoff(ctx context.Context, rawToken string, expectedTenant uuid.UUID) (uuid.UUID, error) {
	row, err := s.store.Queries().ConsumeHandoffToken(ctx, HashToken(rawToken))
	if errors.Is(err, pgx.ErrNoRows) { return uuid.Nil, ErrInvalidToken }
	if err != nil { return uuid.Nil, err }
	if row.TenantID != expectedTenant { return uuid.Nil, ErrInvalidToken }
	return row.IdentityID, nil
}
```

`queries/handoff.sql`:
```sql
-- name: InsertHandoffToken :exec
INSERT INTO auth_handoff_tokens (token_hash, identity_id, tenant_id, expires_at)
VALUES ($1, $2, $3, $4);

-- name: ConsumeHandoffToken :one
UPDATE auth_handoff_tokens SET used_at = now()
WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
RETURNING identity_id, tenant_id;
```

- [ ] **Step 5:** `make generate`; `go build ./...`; commit `feat(auth): identity credential flows + handoff mint/consume`.

### Task B5: Handlers — Login/GetMe + memberships/handoff/accept

**Files:** `internal/api/auth_handlers.go`, `internal/api/auth_chooser_handlers.go` (new), `internal/api/router.go`, `openapi/openapi.yaml`

- [ ] **Step 1: OpenAPI** — add to `openapi/openapi.yaml`:
  - `Me`: add `isPlatformAdmin: {type: boolean}` (required).
  - New schemas `Membership {tenantId(uuid), slug, name, role, host}`, `MembershipList {identity: {displayName,email}, municipalities: [Membership], isPlatformAdmin}`, `HandoffRequest {tenantId(uuid)}`, `HandoffResponse {host, token}`, `KnownMunicipality {name, host}`.
  - Operations: `GET /auth/memberships` (200 MembershipList; 401), `POST /auth/handoff` (200 HandoffResponse; 400; 401), `GET /auth/known-municipalities` (200 array of KnownMunicipality).
  - Do NOT add `/auth/accept` (hand-mounted redirect).
- [ ] **Step 2:** `make generate`; `go build ./...` (handlers now missing → implement next).

- [ ] **Step 3: Rework `Login` + `meFrom` + `GetMe`** (auth_handlers.go):

```go
func (s *Server) Login(ctx context.Context, req LoginRequestObject) (LoginResponseObject, error) {
	if req.Body == nil { return Login401Response{}, nil }
	identityID, err := s.auth.LoginIdentity(ctx, string(req.Body.Email), req.Body.Password)
	if err != nil { return Login401Response{}, nil } // collapse to 401
	s.startSession(ctx, identityID)
	// Re-resolve the principal for THIS host so the response reflects role-here.
	return Login200JSONResponse(s.meForCurrentHost(ctx, identityID)), nil
}
```

`startSession(ctx, identityID uuid.UUID)` now renews token + `auth.PutSession(ctx, s.sessions, identityID)` + `EnsureCSRF`. `meForCurrentHost` loads the identity + (if tenant host) the membership to build `Me` — OR simpler: after `PutSession`, call the same `resolvePrincipal` path. Cleanest: have `meFrom(*auth.Identity)` and build the Identity by calling a small exported `auth.Resolve(ctx, store, sessions)` helper. Add `isPlatformAdmin` + role-here to `meFrom`.

`GetMe` unchanged structurally (reads `IdentityFrom(ctx)`), but `meFrom` now sets `Id: id.MembershipID` when present else `id.IdentityID`, `Role: id.Role`, `IsPlatformAdmin: id.IsPlatformAdmin`.

- [ ] **Step 4: Chooser handlers** (auth_chooser_handlers.go):

```go
func (s *Server) GetMemberships(ctx context.Context, _ GetMembershipsRequestObject) (GetMembershipsResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok { return GetMemberships401Response{}, nil }
	rows, err := s.auth.ListMemberships(ctx, id.IdentityID)
	if err != nil { return nil, err }
	var ms []Membership
	for _, r := range rows {
		ms = append(ms, Membership{TenantId: r.TenantID, Slug: r.Slug, Name: r.Name, Role: r.Role, Host: r.Host})
	}
	return GetMemberships200JSONResponse(MembershipList{
		Identity: struct{...}{DisplayName: id.DisplayName, Email: id.Email},
		Municipalities: ms, IsPlatformAdmin: id.IsPlatformAdmin,
	}), nil
}

func (s *Server) CreateHandoff(ctx context.Context, req CreateHandoffRequestObject) (CreateHandoffResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok { return CreateHandoff401Response{}, nil }
	if req.Body == nil { return CreateHandoff400Response{}, nil }
	raw, err := s.auth.MintHandoff(ctx, id.IdentityID, req.Body.TenantId)
	if err != nil { return CreateHandoff400Response{}, nil }
	host, _ := s.auth.TenantHost(ctx, req.Body.TenantId)
	return CreateHandoff200JSONResponse(HandoffResponse{Host: host, Token: raw}), nil
}
```

`handleAuthAccept` (hand-mounted, plain chi — mirrors `handleDepthTile` mounting style):

```go
// GET /auth/accept?token=... — consume a handoff token at the TARGET host, mint a fresh
// host-scoped session for the identity, redirect to "/". Tenant-host only.
func (s *Server) handleAuthAccept(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	tenant, ok := tenancy.FromContext(ctx)
	if !ok { http.Redirect(w, r, "/", http.StatusFound); return } // apex: nothing to accept
	token := r.URL.Query().Get("token")
	identityID, err := s.auth.ConsumeHandoff(ctx, token, tenant.ID)
	if err != nil {
		http.Redirect(w, r, "/login?handoff=invalid", http.StatusFound); return
	}
	s.startSession(ctx, identityID) // mints a session under THIS host's cookie
	http.Redirect(w, r, "/", http.StatusFound)
}
```

- [ ] **Step 5: `ListKnownMunicipalities`** — public (no tenancy required), non-RLS via `Queries()`. Add to `queries/identities.sql`:

```sql
-- name: ListKnownMunicipalities :many
-- Public directory for the apex chooser's empty state: every tenant with a primary host.
-- Hostless tenants are excluded (can't be visited). Non-RLS.
SELECT t.name, d.hostname AS host
FROM tenants t
JOIN tenant_domains d ON d.tenant_id = t.id AND d.is_primary
ORDER BY t.name;
```

- [ ] **Step 6: Router** — in the open `/auth/*` group add:
```go
r.Get("/auth/memberships", si.GetMemberships)
r.Post("/auth/handoff", si.CreateHandoff)
r.Get("/auth/known-municipalities", si.ListKnownMunicipalities)
r.Get("/auth/accept", server.handleAuthAccept) // hand-mounted redirect
```
`/auth/memberships` + `/auth/handoff` need an authenticated identity — they self-check `IdentityFrom` (returning 401 when absent) rather than joining the `RequireAuth` group, since they live in the open `/auth/*` group. **This is safe because the whole `/api/v1` router already runs `auth.LoadIdentity` (router.go line 42) before any route** — so the principal is populated for these handlers' self-check. CSRF: `/auth/handoff` POST requires the session CSRF (the apex session has one post-login); `/auth/accept` is a safe GET (CSRF middleware passes it).

- [ ] **Step 7:** `go build ./...`; commit `feat(auth): apex memberships + handoff + accept endpoints`.

### Task B-final: Migration 0050/0051 — finalize `users` + drop dead columns + drop legacy auth

**Files:** `backend/migrations/0050_users_finalize.up/down.sql`, `backend/migrations/0051_drop_legacy_auth.up/down.sql`, `backend/sqlc.yaml`

**Prerequisite:** this lands AFTER Task B4 reworks `CreateUser`→`CreateMembership` to supply `identity_id`. Only then is it safe to enforce NOT NULL (every live INSERT now supplies it).

- [ ] **Step 1: 0050 up** — enforce the deferred `users` constraints (from A2) AND drop the dead credential columns now that the app reads identities:

```sql
-- 0050_users_finalize.up.sql
-- Enforce the membership constraints deferred from 0046 (now that CreateMembership supplies
-- identity_id), backfilling any rows created during the additive window, then drop the dead
-- credential/profile columns (now owned by identities).
UPDATE users u SET identity_id = i.id
FROM identities i WHERE u.identity_id IS NULL AND i.email = lower(u.email);
ALTER TABLE users ALTER COLUMN identity_id SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_tenant_identity_unique UNIQUE (tenant_id, identity_id);

ALTER TABLE users DROP COLUMN password_hash;
ALTER TABLE users DROP COLUMN email_verified_at;
ALTER TABLE users DROP COLUMN display_name;
ALTER TABLE users DROP COLUMN profile_values;
```
Down: drop the unique constraint, drop NOT NULL (`ALTER COLUMN identity_id DROP NOT NULL`), and re-add the four columns (nullable; data not restored — documented lossy).

- [ ] **Step 2: 0051 up** — drop `platform_admins`, `platform_auth_tokens`, AND the legacy tenant-scoped `auth_tokens` (all folded into identities + the non-RLS `identity_auth_tokens`). Down: recreate the three tables (shape only, incl. re-enabling `auth_tokens` RLS as in 0009). Verify no remaining query/code references them (`grep -rn "platform_admins\|platform_auth_tokens\|auth_tokens\b" backend/` returns only the migration files) before dropping.

- [ ] **Step 3: sqlc list** — add both up files; regen; `go build ./...`.
- [ ] **Step 4: Reversibility tests** for 0050/0051; run the full `go test ./internal/db/`.
- [ ] **Step 5: Commit** `feat(auth): drop dead user-credential columns + platform_admins (folded into identities)`.

### Task B6: Update auth e2e + seed

**Files:** `internal/api/auth_e2e_test.go` (+ any auth_test.go), `seed/seed.sql`, `seed/prod_ptown.sql`

- [ ] **Step 1:** Rework the auth e2e: one credential logs in at any host; the existing "cross_tenant_session_rejected" test now asserts that a Provincetown handoff-minted session is rejected on Gloucester (host-scoped cookie) AND that a session for an identity with no Gloucester membership has no admin role there. Add: apex login → `/auth/memberships` shape; handoff happy-path + replay(401) + expired(401) + wrong-tenant(401).
- [ ] **Step 2:** Update seed SQL: insert an `identities` row per demo person and a `users` membership referencing it (instead of users with passwords + a `platform_admins` row). Mirror the collapse: a demo super-admin identity with `is_platform_admin=true`; demo tenant admins as memberships of their identity.
- [ ] **Step 3:** `go test ./... -timeout 300s` green.
- [ ] **Step 4: Commit** `test(auth): identity-based auth e2e + seed`.

---

# PHASE C — Globally-shared data + HM usage-visibility

Goal: repoint vessels/insurance/profile reads+writes to the identity; HM reads become usage-link-scoped; add the cross-tenant visibility tests (hard gate).

### Task C1: Migration 0052 (vessels/insurance global) + self-service → identity

**Files:** `backend/migrations/0052_vessels_insurance_global.up/down.sql`, `backend/sqlc.yaml`, `internal/vessels/*.go`, `queries/vessels.sql`, `internal/api/vessel_handlers.go`

**This task lands the destructive vessels/insurance migration TOGETHER with the query+Go rework**, in one commit, so build + the full suite stay green (dropping `tenant_id`/`user_id` regenerates the gen structs, which breaks the vessels Go until it's repointed — so they must change together).

- [ ] **Step 0 — Migration 0052 (the deferred destructive drops from A3/A4):**

```sql
-- 0052_vessels_insurance_global.up.sql
-- Finalize vessels + insurance_policies as GLOBAL (identity-owned). Backfill any identity_id
-- created during the additive window, enforce NOT NULL, drop tenant scoping + RLS. Visibility
-- to an HM is now derived from usage links (Task C2), not a tenant_id column.
UPDATE vessels v SET identity_id = u.identity_id
  FROM users u WHERE v.identity_id IS NULL AND u.id = v.user_id;
ALTER TABLE vessels ALTER COLUMN identity_id SET NOT NULL;
ALTER TABLE vessels DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON vessels;
ALTER TABLE vessels DROP COLUMN tenant_id;
ALTER TABLE vessels DROP COLUMN user_id;

UPDATE insurance_policies ip SET identity_id = u.identity_id
  FROM users u WHERE ip.identity_id IS NULL AND u.id = ip.user_id;
ALTER TABLE insurance_policies ALTER COLUMN identity_id SET NOT NULL;
ALTER TABLE insurance_policies DISABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_policies;
ALTER TABLE insurance_policies DROP COLUMN tenant_id;
ALTER TABLE insurance_policies DROP COLUMN user_id;
```

Down (shape-reversible, lossy — mirror the A3-down approach that was moved here): re-add `tenant_id`/`user_id` (nullable→backfill from the identity's oldest membership→NOT NULL), re-add the FKs, re-enable + re-create the `tenant_isolation` RLS policy on both tables, drop NOT NULL on `identity_id`. Add `0052_vessels_insurance_global.up.sql` to `sqlc.yaml`. Add a reversibility test.

- [ ] **Step 1:** Repoint `vessels.Service` self-service methods (`ListMine`/`Get`/`Create`/`Update`/`Delete`, insurance CRUD) from `user_id` to `identity_id`. The acting key is `auth.Identity.IdentityID` (global), NOT `MembershipID`. Update handlers in `internal/api/vessel_handlers.go` to pass `id.IdentityID`.
- [ ] **Step 2:** `Create`/`Update` must set the denormalized `vessel_type_name`/`vessel_type_slug` from the chosen origin type. Reading the origin type's schema for validation runs under `WithTenantTx(originTenant)` — for a NEW vessel, the origin tenant is the current host's tenant; for an edit, it's the vessel's origin type's tenant. Add a `GetVesselTypeForIdentityEdit` path: resolve the type's tenant from `vessel_type_id` (a non-RLS lookup of `vessel_types.tenant_id`), then `WithTenantTx(thatTenant)` to read fields + validate. **Write the failing test first** (`internal/vessels` DB-backed test): a person edits their vessel while the request host is a DIFFERENT tenant than the vessel's origin type → the edit validates against the origin schema and succeeds.
- [ ] **Step 3:** Update `queries/vessels.sql`: `ListVesselsByIdentity`, `GetVesselForIdentity`, `CreateVessel`(identity_id + denorm type), etc. Drop `tenant_id`/`user_id` references.
- [ ] **Step 4:** `make generate`; tests green; commit `feat(vessels): self-service vessels/insurance keyed by global identity`.

### Task C2: HM read surfaces → usage-link joins

**Files:** `queries/vessels.sql`, `internal/vessels/types_admin.go`/HM read methods, `internal/api/vessel_handlers.go`, `internal/api/admin_handlers.go`, `internal/profile/*`

- [ ] **Step 1: `GET /admin/vessels`** → "distinct vessels referenced by applications/permits at T." New query `ListVesselsUsedAtTenant` (RLS via WithTenantTx on the tenant-scoped `permit_applications`/`permits`):

```sql
-- name: ListVesselsUsedAtTenant :many
-- Vessels surfaced to an HM = referenced by an application/permit at this tenant. RLS on
-- permit_applications/permits roots the visibility; vessels itself is global (no tenant_id).
SELECT DISTINCT v.id, v.identity_id, v.name, v.length_ft, v.commercial,
       v.vessel_type_name, v.vessel_type_slug, v.field_values,
       i.display_name AS owner_name, i.email AS owner_email
FROM vessels v
JOIN identities i ON i.id = v.identity_id
WHERE v.id IN (
  SELECT pa.vessel_id FROM permit_applications pa WHERE pa.vessel_id IS NOT NULL
  UNION
  SELECT pm_pa.vessel_id FROM permits pm
    JOIN permit_applications pm_pa ON pm_pa.id = pm.application_id
    WHERE pm_pa.vessel_id IS NOT NULL
)
ORDER BY owner_name;
```

> The `IN (...)` subqueries hit `permit_applications`/`permits`, which are RLS-forced — so inside `WithTenantTx(T)` they only see T's rows. `vessels`/`identities` are global (no RLS) but are only reachable through those tenant-scoped ids. This is the load-bearing invariant — **no query may select a global vessel by id for an HM without going through this usage root.**

- [ ] **Step 2:** `GET /admin/users/{id}/vessels` + `/insurance` → scope to "used at T for that person" (add `AND v.identity_id = $1`, where `$1` is the target user's identity — resolve the membership's `identity_id` first). Insurance reached via the vessels used at T (a policy is visible iff a vessel linked to it was used at T).
- [ ] **Step 3:** `GET /admin/users/{id}/profile` → read the person's global `profile_values` (from `identities` via the membership's identity_id) rendered against T's schema. `PUT /admin/users/{id}/profile` writes `identities.profile_values`.
- [ ] **Step 4:** Profile service: `GetProfile`/`SaveProfile` key by `identity_id`; the merge-not-blank + `full_name → display_name` sync now writes `identities.display_name`; auto-clear conditional stays membership-keyed (`ClearConditionalForHolder(membershipID)`), so the boater's profile completion must clear conditionals across ALL their memberships → loop their memberships, or change `ClearConditionalForHolder` to accept identity and join permits→application→holder. **Decision:** add `ClearConditionalForIdentity` = `UPDATE permits SET conditional=false WHERE holder_user_id IN (SELECT id FROM users WHERE identity_id=$1) AND conditional` and call it on profile completion.
- [ ] **Step 5:** `make generate`; tests; commit `feat(vessels,profile): HM reads scoped to usage at the tenant; profile global`.

### Task C-iso: Usage-link isolation tests (HARD GATE)

**Files:** `internal/api/admin_vessels_e2e_test.go` (extend), `internal/db/isolation_test.go`

- [ ] **Step 1: Write the failing tests.** Two tenants A,B; one identity with memberships at both; a vessel used (applied with) ONLY at A. Assert:
  - A-admin `GET /admin/vessels` includes the vessel; B-admin `GET /admin/vessels` does NOT.
  - A-admin `GET /admin/users/{personAtA}/vessels` includes it; B-admin `GET /admin/users/{personAtB}/vessels` does NOT.
  - The owner's `GET /vessels/mine` (at either host) includes it (their own global data).
- [ ] **Step 1b: Add a query-layer negative assertion too** — call `ListVesselsUsedAtTenant` directly under `WithTenantTx(B)` and assert it returns zero rows for an A-only vessel. This catches a regression even if a handler accidentally bypasses the usage root (defense beyond the HTTP e2e).
- [ ] **Step 2:** Implement until green (likely already correct from C2; this test is the gate that proves it).
- [ ] **Step 3: Commit** `test(isolation): HM sees a global vessel only via usage at their tenant`.

### Task C3: Applications/permits repoint review

**Files:** `internal/applications/*`

- [ ] **Step 1:** Audit `internal/applications` for `user_id`/vessel reads. `permit_applications.vessel_id` already references the (now global) `vessels` — the snapshot logic (`GetVesselForUser`) must change: a vessel is no longer holder-scoped by `user_id` but by `identity_id`. Update `GetVesselForUser(vesselID, userID)` → `GetVesselForIdentity(vesselID, identityID)` so a person can only apply with their OWN vessel (identity match), preserving the original security property. `GetVesselForAdmin` (holder-agnostic) becomes a global read gated by the usage invariant at the call site (the admin detail view reaches it via the application's `vessel_id`, which is tenant-rooted).
- [ ] **Step 2:** `Submit`/`GetDetail` use `id.IdentityID` for the applicant's vessel; the applicant's membership (`id.MembershipID`) is the `holder_user_id` for permits/moorings (unchanged ownership model).
- [ ] **Step 3:** Run the full applications e2e suite; fix fallout; commit `feat(applications): apply uses the global vessel keyed by identity`.

---

# PHASE D — Web (chooser, login branch, account pages)

### Task D1: AuthProvider + Me type

**Files:** `web/src/auth/AuthProvider.tsx`

- [ ] **Step 1:** `Me` now includes `isPlatformAdmin` (from regenerated `@harbor/core`). Expose it on the auth context. `me` reflects the current host's principal (role may be empty for a role-less visitor) — handle a logged-in user with `role===""` (authenticated visitor).
- [ ] **Step 2:** Add `fetchMemberships()` (`GET /auth/memberships`) and `handoff(tenantId)` (`POST /auth/handoff` → navigate to `https://{host}/auth/accept?token=...`). Keep CSRF auto-injection (already global).
- [ ] **Step 3:** Commit `feat(web): auth context exposes isPlatformAdmin + memberships/handoff`.

### Task D2: Chooser page + apex Root routing

**Files:** `web/src/pages/ChooseMunicipality.tsx` (new), `web/src/App.tsx`, `internal/webui/embed.go` (routeTable)

- [ ] **Step 1: Write the MSW+RTL test first** (`ChooseMunicipality.test.tsx`):
  - 0 destinations → empty state lists known municipalities (mock `GET /auth/known-municipalities`).
  - 2+ destinations → a card per municipality; a Super-admin card iff `isPlatformAdmin`; clicking a municipality card POSTs `/auth/handoff` and triggers navigation to the returned host (assert the handoff POST + the computed redirect URL).
  - 1 destination → auto-redirect (assert no chooser UI renders; the handoff fires immediately).
- [ ] **Step 2: Implement** `ChooseMunicipality` (`usePageTitle("Choose municipality")` per #13): fetch memberships; compute `destinations = municipalities.length + (isPlatformAdmin?1:0)`; render per the 0/1/2+ rule. Single destination → call `handoff` (or navigate to `/admin/municipalities` if the sole destination is super-admin) in an effect.
- [ ] **Step 3:** Apex `Root` (App.tsx): logged-out → `Landing`; logged-in identity → `ChooseMunicipality` (replaces the current "super-admin → /admin/municipalities" hard redirect; that now happens only when the dashboard is the sole/explicit choice). Add `/admin/municipalities` route guard unchanged (RequireSuperAdmin equivalent client gate).
- [ ] **Step 4:** Add `routeTable` entry in `internal/webui/embed.go`: `/` apex already mapped; add the chooser title where appropriate (the chooser renders at apex `/`, so the apex root title can stay marketing for logged-out; logged-in is client-side). Add `/choose` only if you route it separately. (Keep it at apex `/` to avoid a new route.)
- [ ] **Step 5:** `pnpm --filter web test` + `build`; commit `feat(web): apex municipality chooser + seamless single-destination handoff`.

### Task D3: Login page branch

**Files:** `web/src/pages/Login.tsx`

- [ ] **Step 1:** After a successful login, branch on host: tenant host → `nav("/")` (unchanged); apex → `nav("/")` which now renders the chooser (or, if you keep a dedicated route, `nav("/choose")`). Handle `?handoff=invalid` query (from a failed `/auth/accept`) with a flash "That sign-in link expired — please sign in again."
- [ ] **Step 2:** No copy change to the form. Keep "Invalid email or password." for 401.
- [ ] **Step 3:** Update/extend `Login.test.tsx` if present; `pnpm --filter web test`; commit `feat(web): login routes to the chooser at the apex`.

### Task D4: Account pages sanity (no UX change)

**Files:** `web/src/pages/MyVessels.tsx`, `MyInsurance.tsx`, `MyProfile.tsx` (verify only)

- [ ] **Step 1:** Confirm these consume `/vessels/mine`, `/insurance-policies/mine`, `/me/profile` unchanged — they now return global data. No code change expected; run their existing tests.
- [ ] **Step 2:** If any test mocked tenant-scoped behavior, adjust the MSW fixtures. Commit only if changed.

---

# PHASE E — Docs & final gate

### Task E1: Update CLAUDE.md (#12)

**Files:** `CLAUDE.md`

- [ ] Update the **Auth (built)** section: two realms → one global identity + per-host memberships; super-admin folded as `is_platform_admin`; login authenticates the global credential at any host; the apex chooser + cross-host handoff; claim/reset is identity-wide.
- [ ] Update **Multi-tenancy mechanics**: `users` is now a membership; `vessels`/`insurance_policies` are global (no RLS), HM-visible via usage links; the new non-RLS tables (`identities`, `auth_handoff_tokens`).
- [ ] Update **Vessels** + **Applicant profile** sections: identity-owned, usage-visibility.
- [ ] Note the migration series 0045–0051 + the lossy-collapse limitation.
- [ ] Update the bootstrapping note (first super-admin is now an `identities` row with `is_platform_admin=true`).
- [ ] Commit `docs: CLAUDE.md — unified cross-municipality identity`.

### Task E2: Full gate

- [ ] `cd backend && go test ./... -timeout 300s` — green (isolation + usage-link + migration reversibility + auth e2e).
- [ ] `pnpm --filter web test` — green.
- [ ] `pnpm --filter web build` — green.
- [ ] `cd backend && go build ./... && go vet ./...` — clean.
- [ ] Manual smoke (per `harbor start`): apex login with a single-membership boater → seamless land on their subdomain; apex login with a super-admin who also has a membership → chooser shows both; a brand-new identity applies at a second municipality → membership created, profile/vessel already available to that HM after the application.
- [ ] Final commit / open PR.

---

## Risks & watch-items (for the executor)

- **The membership insert is RLS-forced** — always create a `users` membership inside `WithTenantTx`. The identity upsert is non-RLS and works in the same tx.
- **`permits.holder_user_id` / `moorings.owner_user_id` stay membership-keyed** (a permit belongs to a person *at a tenant*). Do NOT repoint them to identity — only credential/vessels/insurance/profile go global.
- **No `tenant_id` backstop on vessels/insurance** — every HM read MUST root in a usage join on a tenant-scoped table. Task C-iso is the gate that proves it; treat a failure there as a release blocker equal to the cross-tenant isolation test.
- **Token TTLs/single-use** — handoff (60s, single-use, tenant-bound) and claim/reset (24h, single-use) tokens are hashed at rest (#16). Never log raw tokens.
- **Phase ordering for green builds** — additive migrations (A) land first; destructive drops (B-final, 0050/0051) land only after the app reads identities. Don't reorder.
- **Email lowercasing** — the identity email is the global key; always `strings.ToLower` on login/create and store lowercased (the collapse backfill used `lower()`).
