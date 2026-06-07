# Permit-type slugs + deep linking — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Give each permit type a unique-per-municipality URL slug and deep-link the admin builder (`/admin/permit-types/:slug`) + the public apply page (`/apply/:slug`).

**Architecture:** Mirror the existing tenant-slug pattern. Migration 0031 adds `slug` to `permit_types` (`UNIQUE(tenant_id, slug)`) with a procedural backfill; the slug is auto-suggested from the name, editable, and stable on rename. Add admin + public by-slug read endpoints, and make the existing list+inline-builder pages URL-aware (minimal refactor).

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate, PostGIS), OpenAPI-first (oapi-codegen v2.7.0 + openapi-typescript), React+Vite+TS+React Router.

**Spec:** `docs/superpowers/specs/2026-06-06-permit-type-slugs-design.md`

---

## Conventions (every task)
- **Backend tests:** `cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s`.
- **Codegen:** `export PATH="$PATH:$(go env GOPATH)/bin" && make generate` (regenerates `internal/api/gen.go` + `packages/core/src/generated/schema.ts` from `openapi/openapi.yaml` — NEVER hand-edit; re-running must leave `git diff` clean). sqlc: edit `backend/queries/*.sql`, `cd backend && sqlc generate`. New migration `.up.sql` → `backend/sqlc.yaml`.
- **Frontend:** `pnpm --filter web build`. `gofmt -w` touched .go files. Commit after each task; trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Branch `permit-type-slugs` off master.
- **Gate:** the cross-tenant isolation test (`internal/db/isolation_test.go`) + Slices 1–3 + permit/apply suites stay green.
- **Slug format:** reuse the tenant regex `^[a-z0-9]+(?:-[a-z0-9]+)*$`.

> **Transitional note:** the backend tasks change the OpenAPI contract (slug fields, the 200-with-body PUT, two by-slug ops). The frontend won't compile against the new contract until the web task; only the web task runs `pnpm build`, so that's expected.

## File map
| File | Responsibility |
|---|---|
| `backend/migrations/0031_permit_type_slugs.{up,down}.sql`, `sqlc.yaml` | add `slug` + `UNIQUE(tenant_id,slug)` + procedural backfill |
| `backend/queries/{permit_types,applications}.sql` | slug in List/Create/Update; `GetPermitTypeBySlug`; apply by-slug read |
| `backend/internal/permits/service.go` | slug on DTO/inputs, `slugify`, sentinels + 23505, `GetBySlug`, `GetApplyPermitTypeBySlug`, `assembleApplyPermitType`, `SeedMooringType` slug |
| `backend/internal/api/permit_handlers.go`, `router.go` | slug mapping/validation, 409/400, PUT→200+body, two by-slug routes |
| `openapi/openapi.yaml` | slug fields, 409 on POST/PUT, PUT 200 body, the two by-slug ops |
| `backend/seed/*.sql` | Mooring slug |
| `web/src/App.tsx`, `web/src/pages/{AdminPermitTypes,Apply}.tsx`, `web/src/lib/slugify.ts` | routes + URL-aware pages + slug field |
| `CLAUDE.md` | permit-types + apply sections |

---

## Phase A — backend

### Task A1: Migration 0031 + slug through the catalog (create/update/list + validation)

**Files:** the migration, `sqlc.yaml`, `queries/permit_types.sql`, `internal/permits/service.go`, `internal/api/permit_handlers.go`, `openapi/openapi.yaml`, `backend/seed/*.sql`.

- [ ] **Step 1 — read precedent.** Confirm latest migration is `0030` (yours = **0031**). Read the tenant-slug pattern: `0002_tenants.up.sql` (`slug text NOT NULL UNIQUE`), `internal/platform/service.go` (`slugRe`, `isUniqueViolation` checking pg code `23505`, `ErrInvalidSlug`/`ErrConflict`, duplicate→409), `queries/tenants.sql` `GetTenantBySlug`, the `/admin/tenants/by-slug/{slug}` handler in `internal/api/platform_handlers.go`. Read `permit_types.sql` (`ListPermitTypes`/`CreatePermitType`/`UpdatePermitType`), `internal/permits/service.go` (`PermitType`, `Create`/`Update`/`SeedMooringType`), `internal/api/permit_handlers.go` (`buildPermitInput`/`permitTypeToAPI`/the create+update handlers).

- [ ] **Step 2 — migration up** `backend/migrations/0031_permit_type_slugs.up.sql`: `ADD COLUMN slug text NOT NULL DEFAULT ''`, then the **procedural backfill** DO-block from spec §3 (loop per `(tenant_id, created_at, id)`, slugify the name, append `-N` until unique within the tenant against already-assigned slugs), then `ALTER TABLE permit_types ALTER COLUMN slug DROP DEFAULT;` and `ALTER TABLE permit_types ADD CONSTRAINT permit_types_tenant_slug_key UNIQUE (tenant_id, slug);`. **Down** `0031_…down.sql`: `ALTER TABLE permit_types DROP CONSTRAINT permit_types_tenant_slug_key; ALTER TABLE permit_types DROP COLUMN slug;`. Add `migrations/0031_permit_type_slugs.up.sql` to `backend/sqlc.yaml` after 0030.

- [ ] **Step 3 — queries** (`queries/permit_types.sql`): add `slug` to the `ListPermitTypes` SELECT, the `CreatePermitType` INSERT (column + param), and the `UpdatePermitType` set-list (COALESCE `sqlc.narg` partial-update, like the other editable fields). `sqlc generate`.

- [ ] **Step 4 — `slugify` + sentinels** (`internal/permits/service.go`): add `func slugify(name string) string` (lowercase; replace `[^a-z0-9]+` runs with `-`; trim leading/trailing `-`; empty → `"permit"`) and the regex `slugRe = ^[a-z0-9]+(?:-[a-z0-9]+)*$`. Add `ErrInvalidSlug` + `ErrDuplicateSlug` sentinels and an `isUniqueViolation(err)` helper (pg `23505` via `errors.As(*pgconn.PgError)` — copy the platform pattern). Add `Slug string` to the `PermitType` DTO + `CreateInput` + the `UpdateInput` pointer set.

- [ ] **Step 5 — Create/Update slug logic** (`internal/permits/service.go`): in `Create`, resolve the slug — if input slug non-empty: normalize + `slugRe` check (→ `ErrInvalidSlug`); else `slugify(name)`. Pass it to `CreatePermitType`; if the insert returns a unique violation → `ErrDuplicateSlug`. In `Update`, if a slug is provided: normalize + format-check; pass through the COALESCE update; unique violation → `ErrDuplicateSlug` (rely on the DB constraint — NO hand-rolled exclude-self pre-check). Map both in List/Create/Update DTO conversions.

- [ ] **Step 6 — `SeedMooringType` + seeds:** `SeedMooringType` passes `slug: "mooring-permit"` to `CreatePermitType`. `backend/seed/seed.sql` + `prod_ptown.sql`: the Mooring `permit_types` INSERTs add `slug` (`'mooring-permit'`). (Do NOT touch migration 0025.)

- [ ] **Step 7 — OpenAPI + handlers** (`openapi/openapi.yaml`, `internal/api/permit_handlers.go`): add `slug` to `PermitType` (required) + `PermitTypeInput` (optional). **Change `PUT /admin/permit-types/{id}` to return `200` + `PermitType`** (was 204) and add a **`409`** response to both `POST` and `PUT`. Regenerate. In `permitTypeToAPI` map `slug`; in `buildPermitInput` carry the optional slug (validate format if present → 400, else leave for the service to derive); the update handler now loads + returns the updated row via `permitByID` (like create); map `ErrInvalidSlug`→400, `ErrDuplicateSlug`→409 in both handlers.

- [ ] **Step 8 (TDD) — e2e** (`permit_types_e2e_test.go`): create with an explicit slug → echoes it; create with slug omitted → derives from name; a second create with the same slug → **409**; a malformed slug (`"Bad Slug!"`) → **400**; update changes the slug (200 + body shows new slug); **renaming the name without sending a new slug leaves the slug unchanged**; two DIFFERENT tenants both create `mooring-permit` (RLS — both succeed). Non-admin → 403 (existing gate).

- [ ] **Step 9 — reversibility test:** add `TestMigration0031DownIsReversible` to `internal/platform/seed_mooring_test.go` (sibling template). Optionally assert post-up that every permit_type has a non-empty slug and the seeded mooring type → `mooring-permit`, and that a deliberately-seeded **collision set** (a type named "Permit" + an all-symbols-named type in one tenant; a "Kayak Rack 2" + two "Kayak Rack") backfills to distinct slugs (no UNIQUE failure). Full suite green; `gofmt -w`; `make generate` diff clean. Commit: `feat(permits): permit-type slugs (migration 0031)`.

### Task A2: By-slug reads (admin + public apply)

**Files:** `queries/{permit_types,applications}.sql`, `internal/permits/service.go`, `internal/api/permit_handlers.go` + `router.go`, `openapi/openapi.yaml`.

- [ ] **Step 0 — add `slug` to the apply contract too.** The public Apply *list* cards link to
  `/apply/{slug}` (B1 Step 4), so `ApplyPermitType` needs the slug. Add `slug` to the `ApplyPermitType`
  OpenAPI schema (required) + the `permits.ApplyPermitType` Go DTO + `applyPermitTypeToAPI`, and ensure
  the apply-list query (the one `ListApplyPermitTypes` runs, in `queries/applications.sql` or
  `permit_types.sql`) and the new by-slug read both `SELECT slug`. Regenerate.

- [ ] **Step 1 — admin by-slug.** Add `GetPermitTypeBySlug :one` (`queries/permit_types.sql`) — `SELECT … FROM permit_types WHERE slug = $1` (RLS-tenant-scoped; mirror `GetTenantBySlug`). `sqlc generate`. **Note:** there is no service-layer single-row aggregator today — `permitByID` is a **`*Server` (API-layer) method** (`permit_handlers.go`) that calls `s.permits.List` and filters by id, returning an API `PermitType`. So implement the admin by-slug handler as: resolve the slug→id via `GetPermitTypeBySlug` (under the admin tenant ctx), then reuse the existing `permitByID(ctx, tid, id)` to return the aggregate (no drift — same assembler). Add `GET /admin/permit-types/by-slug/{slug}` to OpenAPI (`auth.RequireAdmin`, 200 `PermitType`, 404). Wire `router.go` (mirror `GetTenantBySlug`). Regenerate.

- [ ] **Step 2 — extract `assembleApplyPermitType`.** In `internal/permits/service.go`, `ListApplyPermitTypes`
  computes availability per row (`computeCapacity`/`availabilityState`) in its row loop, and filters
  spots in a **separate pre-loop pass** (builds a `bySpot`/available-spots map via `SpotHasActivePermit`
  over all spots first). Extract `assembleApplyPermitType(ctx, q, coreRow, fields, spots) (ApplyPermitType, error)`
  that, **for one type**, computes availability AND filters that type's spots to the available ones itself
  (taking the full spots slice or this type's spots). Have `ListApplyPermitTypes` call it per row (drop the
  pre-built `bySpot` map). This must be a behavior-preserving refactor — the existing apply e2e (which
  asserts a taken spot is hidden) must stay green; run it to confirm before/after.

- [ ] **Step 3 — public apply by-slug.** Add `permits.GetApplyPermitTypeBySlug(ctx, tid, slug)` (one `WithTenantTx`): load the **active** type by slug (+ its fields/spots), return `assembleApplyPermitType(...)`; not-found or inactive → a not-found error. Add `GET /apply/permit-types/by-slug/{slug}` to OpenAPI under the public tenant-required group (`tenancy.RequireTenant`, auth optional; 200 `ApplyPermitType`, 404 unknown/inactive/apex). Handler + wire `router.go` (alongside `/apply/permit-types`). Regenerate.

- [ ] **Step 4 (TDD) — e2e.** Admin: `GET /admin/permit-types/by-slug/{slug}` returns the aggregate for a known slug; 404 unknown; non-admin → 403. Apply: `GET /apply/permit-types/by-slug/{slug}` → 200 with the `ApplyPermitType` (availability fields present) for an active type; an **inactive** type → 404; unknown slug → 404; at the apex (no tenant) → 404. Full suite green; `make generate` diff clean. Commit: `feat(permits): admin + public apply by-slug reads`.

## Phase B — web

### Task B1: Slug-aware admin + apply pages + slug field

**Files:** `web/src/lib/slugify.ts` (new), `web/src/App.tsx`, `web/src/pages/AdminPermitTypes.tsx`, `web/src/pages/Apply.tsx`.

- [ ] **Step 1 — `slugify` TS util** (`web/src/lib/slugify.ts`): mirror the Go helper (lowercase, `[^a-z0-9]+`→`-`, trim `-`). Small, pure, exported.

- [ ] **Step 2 — routes** (`web/src/App.tsx`): add `/admin/permit-types/:slug` (`RequireAdmin` → `AdminPermitTypes`) and `/apply/:slug` (tenant, no auth → `Apply`), keeping the base `/admin/permit-types` and `/apply`. (Mirror the existing `/admin/municipalities/:slug` declaration.)

- [ ] **Step 3 — `AdminPermitTypes.tsx` URL-aware + slug field.**
  - `const { slug } = useParams(); const nav = useNavigate();` On load (and when `slug`/the list changes), if `slug` is set, open that type's editor (find it in the fetched list by `slug`, or fetch `/admin/permit-types/by-slug/{slug}`) via `setDraft(toDraft(found))`; if not found, show a gentle "not found" and the list.
  - The list row "edit" action `nav(`/admin/permit-types/${p.slug}`)` (instead of only `setDraft`); Cancel/close `nav("/admin/permit-types")`.
  - Add an editable **Link / slug** field to the builder (with a `…/admin/permit-types/{slug}` preview). For a NEW draft, auto-fill from the name via `slugify` **only while untouched** (a `slugTouched` flag set on manual edit); for an existing type show the saved slug, untouched by rename.
  - `save()` sends `slug` in the create/update body. On success read the slug from the **returned `PermitType`** (create returns it; PUT now returns 200 + body) and `nav(`/admin/permit-types/${returned.slug}`)`. On a **409** show an inline "That link is already taken — pick another" on the slug field (don't blow away the form).
  - `usePageTitle(draft?.name ? draft.name : "Permit types")`.

- [ ] **Step 4 — `Apply.tsx` URL-aware.**
  - `const { slug } = useParams();` When set, fetch `/apply/permit-types/by-slug/{slug}` and open that type's apply form expanded (the built-in **Mooring** type — `spatialMode==="mooring"` — hands off to the map flow exactly as the list does). Unknown/inactive → a friendly "That permit type isn't available" + a link back to `/apply`.
  - Give each apply card a shareable per-type link (`/apply/{slug}`).
  - `usePageTitle` reflects the open type's name when a slug is active.

- [ ] **Step 5** — `pnpm --filter web build` MUST pass (reconciles the contract). Commit: `feat(web): permit-type slug deep links + slug builder field`.

## Phase C — docs + ship

### Task C1: CLAUDE.md + full gate (controller ships)

- [ ] **Step 1 — CLAUDE.md:** in the permit-types section, document the `slug` column (unique per tenant, migration 0031), the editable/auto-suggested/stable-on-rename behavior, the two by-slug endpoints, and the deep-link routes (`/admin/permit-types/:slug`, `/apply/:slug`). Note the PUT now returns 200 + body.
- [ ] **Step 2 — full gate:**
  ```
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  cd .. && pnpm --filter web build && export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code
  ```
- [ ] **Step 3** — controller runs superpowers:finishing-a-development-branch: merge `permit-type-slugs` → master, push (deploy runs 0031), verify live (apex health 200; `/api/v1/admin/permit-types/by-slug/mooring-permit` unauth → 401).

## Definition of done (spec §10)
Every permit type has a unique-per-municipality slug (auto-suggested, editable, stable on rename). `/admin/permit-types/{slug}` opens that type's builder + reflects selection in the URL; `/apply/{slug}` opens that type's apply form (Mooring → map); both 404/redirect gracefully. Create/update validate the slug (409 duplicate, 400 malformed). The Mooring type + seeds carry a slug, the isolation test stays green, CLAUDE.md updated.
