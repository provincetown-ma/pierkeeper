# Mooring Applications + Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the boater apply-for-a-mooring flow (point / claim-existing / claim-box), the explicit application lifecycle state machine, and the admin review queue — activating the map's "Get a mooring" CTA.

**Architecture:** A new `internal/applications` package owns the state machine + flows. **Submit runs in ONE `WithTenantTx`** (resolve/create applicant, validate placement via the existing `ValidateMooringPoint` SQL, insert application + event, and conditionally flip a `claim_existing` target `available→applied_for`) — all through `gen.Queries`, so the double-claim guard is atomic. Admin transitions (start-review/approve/reject/assign) validate the transition, apply mooring-status effects, write an event, and email the applicant. Seamless apply uses get-or-create (unclaimed) accounts; the confirmation email points new applicants at `/reset` to claim.

**Tech Stack:** Go · chi · pgx · sqlc · golang-migrate · PostGIS · oapi-codegen · Postmark Mailer · React/Vite/TS · MapLibre.

**Spec:** `docs/superpowers/specs/2026-06-02-mooring-applications-design.md`

**Conventions:** spec-first codegen; sqlc DB boundary (geometry as GeoJSON text); tenant-scoped queries in `WithTenantTx` (RLS); `tenancy.RequireTenant` for public tenant routes, `auth.RequireAdmin` for admin; server-side authz; update CLAUDE.md/README same change (#12); commit per task with the `Co-Authored-By` trailer; integration tests use `HARBOR_TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable'` or testcontainers.

---

## File Structure

**backend/migrations/** — `0016_mooring_applications`, `0017_mooring_application_events` (`.up/.down`; tenant-scoped, RLS forced, GiST on `requested_point`). Add `.up.sql` to `sqlc.yaml`.

**backend/queries/applications.sql** — application + event CRUD, admin queue (join users), conditional mooring flip/release/assign, point-in-claim-box check.

**backend/internal/applications/**
- `statemachine.go` — allowed transitions + `CanTransition`. (unit-tested)
- `service.go` — `Submit`, `Withdraw`, `ListMine`, `Queue`, `StartReview`, `Approve`, `Reject`, `Assign`. Deps: `*db.Store`, `auth.Mailer`, `ResetLink func(host string) string` (builds `scheme://host/reset`). Note `CreateMooring`/`AssignExistingMooring` owner params are `pgtype.UUID` — convert from `uuid.UUID`.
- `email.go` — applicant email bodies.
- `statemachine_test.go`, `service_test.go` (integration).

**backend/internal/api/** — `application_handlers.go`; modify `router.go`, `server.go`, `cmd/server/main.go`; `application_e2e_test.go`.

**openapi/openapi.yaml** — apply/withdraw/mine + admin queue/transition endpoints + schemas. Regen Go + TS.

**web/** — apply mode in `pages/Harbor.tsx` + an apply panel component; `pages/MyApplications.tsx`; `pages/AdminApplications.tsx`; `App.tsx` routes.

---

## Phase A — Schema & queries

### Task A1: Migrations

- [ ] **Step 1: `0016_mooring_applications.up.sql`**
```sql
CREATE TABLE mooring_applications (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind           text NOT NULL CHECK (kind IN ('point','claim_existing','claim_box')),
    status         text NOT NULL DEFAULT 'submitted'
        CHECK (status IN ('submitted','under_review','approved','assigned','rejected','withdrawn')),
    requested_point geometry(Point,4326),
    claim_box_id   uuid REFERENCES claim_boxes(id) ON DELETE SET NULL,
    mooring_id     uuid REFERENCES moorings(id) ON DELETE SET NULL,
    note           text NOT NULL DEFAULT '',
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_mooring_applications_geom   ON mooring_applications USING GIST (requested_point);
CREATE INDEX idx_mooring_applications_tstat  ON mooring_applications (tenant_id, status);
CREATE INDEX idx_mooring_applications_user   ON mooring_applications (user_id);
ALTER TABLE mooring_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_applications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_applications
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`.down.sql`: `DROP TABLE IF EXISTS mooring_applications;`

- [ ] **Step 2: `0017_mooring_application_events.up.sql`**
```sql
CREATE TABLE mooring_application_events (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    application_id uuid NOT NULL REFERENCES mooring_applications(id) ON DELETE CASCADE,
    from_status    text,
    to_status      text NOT NULL,
    actor_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
    actor_kind     text NOT NULL CHECK (actor_kind IN ('applicant','admin','system')),
    note           text NOT NULL DEFAULT '',
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_application_events_app ON mooring_application_events (application_id, created_at);
ALTER TABLE mooring_application_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE mooring_application_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mooring_application_events
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
`.down.sql`: `DROP TABLE IF EXISTS mooring_application_events;`

- [ ] **Step 3:** add both `.up.sql` to `backend/sqlc.yaml` schema list (after 0015).
- [ ] **Step 4: apply + verify**
```bash
cd backend && DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' go run ./cmd/migrate
psql 'postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' -tAc "SELECT tablename FROM pg_tables WHERE tablename LIKE 'mooring_application%' ORDER BY 1;"
```
Expected: both tables.
- [ ] **Step 5: commit** `feat(db): mooring_applications + events schema (RLS, GiST)`

### Task A2: queries

- [ ] **Step 1: `backend/queries/applications.sql`** (geometry via GeoJSON text; `sqlc.narg` for the nullable point so `claim_existing` passes NULL)
```sql
-- name: CreateApplication :one
INSERT INTO mooring_applications (tenant_id, user_id, kind, requested_point, claim_box_id, mooring_id, note)
VALUES ($1, $2, $3,
        CASE WHEN sqlc.narg(point)::text IS NULL THEN NULL ELSE ST_SetSRID(ST_GeomFromGeoJSON(sqlc.narg(point)),4326) END,
        sqlc.narg(claim_box_id), sqlc.narg(mooring_id), $4)
RETURNING id, status;

-- name: GetApplication :one
SELECT id, user_id, kind, status, mooring_id, claim_box_id,
       ST_AsGeoJSON(requested_point)::text AS point_json
FROM mooring_applications WHERE id = $1;

-- name: SetApplicationStatus :exec
UPDATE mooring_applications SET status = $2, updated_at = now() WHERE id = $1;

-- name: SetApplicationMooring :exec
UPDATE mooring_applications SET mooring_id = $2, updated_at = now() WHERE id = $1;

-- name: InsertApplicationEvent :exec
INSERT INTO mooring_application_events (tenant_id, application_id, from_status, to_status, actor_user_id, actor_kind, note)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: ListApplicationsForQueue :many
SELECT a.id, a.kind, a.status, a.note, a.created_at,
       ST_AsGeoJSON(a.requested_point)::text AS point_json, a.mooring_id,
       u.email AS applicant_email, u.display_name AS applicant_name
FROM mooring_applications a JOIN users u ON u.id = a.user_id
ORDER BY a.created_at DESC;

-- name: ListMyApplications :many
SELECT id, kind, status, note, created_at, ST_AsGeoJSON(requested_point)::text AS point_json, mooring_id
FROM mooring_applications WHERE user_id = $1 ORDER BY created_at DESC;

-- name: ClaimMooringIfAvailable :one
UPDATE moorings SET status = 'applied_for' WHERE id = $1 AND status = 'available' RETURNING id;

-- name: ReleaseMooring :exec
UPDATE moorings SET status = 'available' WHERE id = $1 AND status = 'applied_for';

-- name: AssignExistingMooring :exec
UPDATE moorings SET status = 'assigned', owner_user_id = $2 WHERE id = $1;

-- name: PointInClaimBox :one
SELECT ST_Contains(geom, ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(point)),4326))::boolean FROM claim_boxes WHERE id = $1;
```
> Reuse existing gen queries inside the service: `ValidateMooringPoint`, `GetUserByEmail`, `CreateUserAccount`, `CreateMooring` (for assign of point/claim_box).

- [ ] **Step 2: generate + build**
```bash
cd backend && sqlc generate && go build ./internal/db/... 2>&1 | head
```
Note generated names (`CreateApplicationParams`, `ClaimMooringIfAvailable` returns `uuid.UUID` + `pgx.ErrNoRows` when not available, `PointInClaimBox` returns `bool`/`interface{}` — add `::boolean` cast if it comes back `interface{}`, like the validation query).
- [ ] **Step 3: commit** `feat(db): sqlc application + event + mooring-flip queries`

---

## Phase B — State machine (TDD)

### Task B1: transition table

**Files:** `backend/internal/applications/statemachine.go`, `statemachine_test.go`.

- [ ] **Step 1: failing test**
```go
package applications

import "testing"

func TestTransitions(t *testing.T) {
	ok := func(f, to string) { if !CanTransition(f, to) { t.Fatalf("expected %s->%s allowed", f, to) } }
	no := func(f, to string) { if CanTransition(f, to) { t.Fatalf("expected %s->%s rejected", f, to) } }
	ok("submitted", "under_review"); ok("submitted", "approved"); ok("submitted", "rejected"); ok("submitted", "withdrawn")
	ok("under_review", "approved"); ok("approved", "assigned"); ok("approved", "rejected")
	no("approved", "withdrawn"); no("assigned", "rejected"); no("rejected", "approved"); no("submitted", "assigned")
}
```
- [ ] **Step 2: run → FAIL.**
- [ ] **Step 3: implement**
```go
package applications

const (
	StatusSubmitted   = "submitted"
	StatusUnderReview = "under_review"
	StatusApproved    = "approved"
	StatusAssigned    = "assigned"
	StatusRejected    = "rejected"
	StatusWithdrawn   = "withdrawn"
)

var allowed = map[string]map[string]bool{
	StatusSubmitted:   {StatusUnderReview: true, StatusApproved: true, StatusRejected: true, StatusWithdrawn: true},
	StatusUnderReview: {StatusApproved: true, StatusRejected: true, StatusWithdrawn: true},
	StatusApproved:    {StatusAssigned: true, StatusRejected: true},
}

// CanTransition reports whether status `from` may move to `to`.
func CanTransition(from, to string) bool { return allowed[from][to] }
```
- [ ] **Step 4: run → PASS; commit** `feat(applications): explicit lifecycle state machine`

---

## Phase C — Submit (atomic, TDD integration)

### Task C1: Service.Submit

**Files:** `backend/internal/applications/service.go`, `service_test.go`.

- [ ] **Step 1: failing integration test** — seed (superuser) a tenant + boundary + a restricted area + an `available` mooring + a claim box; build `*db.Store` on the app pool + a fake Mailer; then assert:
  - `Submit{kind:point, point: valid}` (anonymous, applicant email) → app `submitted`, an unclaimed user created, a `submitted` event, a confirmation email captured.
  - `Submit{kind:point, point: inside restricted}` → error with reason `in_restricted_area` (422-class), no application row.
  - `Submit{kind:claim_existing, mooringId: the available one}` → app submitted AND the mooring is now `applied_for`; a second identical submit → `ErrMooringUnavailable`.
  - `Submit{kind:claim_box, point inside box}` → submitted; point outside the box → error.

- [ ] **Step 2: run → FAIL.**

- [ ] **Step 3: implement `service.go`** — `Service{store, mailer, link}`; `SubmitInput{Kind, Point *string(GeoJSON), ClaimBoxID *uuid, MooringID *uuid, Note string, ApplicantEmail, ApplicantName string, AuthedUserID *uuid}`; sentinel errors (`ErrInvalidPlacement{Reasons}`, `ErrMooringUnavailable`, `ErrBadRequest`). **One `WithTenantTx`:**
  1. resolve user: if `AuthedUserID != nil` use it; else get-or-create by email (`GetUserByEmail`→ on `ErrNoRows` `CreateUserAccount(role=user, hash=nil)`; track `created`).
  2. validate by kind: `point`/`claim_box` → `ValidateMooringPoint(point)`; collect reasons → if any, return `ErrInvalidPlacement`. `claim_box` → also `PointInClaimBox(boxID, point)` must be true. `claim_existing` → `ClaimMooringIfAvailable(mooringID)`; `ErrNoRows` → `ErrMooringUnavailable`.
  3. `CreateApplication(...)` → app id; `InsertApplicationEvent(from="", to=submitted, actor=applicant)`.
  Post-commit (best-effort): email the applicant (`email.go`); if `created`, the body includes the `/reset` claim hint. Return the application id + `created`.

- [ ] **Step 4: run → PASS; commit** `feat(applications): atomic Submit (seamless, validated, claim-flip)`

---

## Phase D — Withdraw, ListMine, admin transitions (TDD integration)

### Task D1: applicant + admin transitions

**Files:** extend `service.go`, `service_test.go`.

- [ ] **Step 1: failing tests:**
  - `Withdraw(appID, userID)` by the owner on a `submitted` app → `withdrawn`; a `claim_existing` target is released to `available`; withdraw by a non-owner → error; withdraw after `approved` → illegal-transition error.
  - `Approve` then `Assign` on a `point` app → a **new mooring** exists at the requested point, `assigned`, owner=applicant; `application.mooring_id` set.
  - `Assign` on a `claim_existing` app → the target mooring `assigned` + owner set.
  - `Reject` on a `claim_existing` app → target released to `available`.
  - illegal transition (e.g. `Assign` from `submitted`) → 409-class error; each successful transition writes an event.

- [ ] **Step 2: run → FAIL.**

- [ ] **Step 3: implement** `Withdraw`, `ListMine`, `Queue`, and `transition(appID, to, actor, note)` used by `StartReview/Approve/Reject/Assign`. `transition`: load app (`GetApplication`), `CanTransition(app.status,to)` else `ErrIllegalTransition`; apply effects in the tx:
  - `reject`/`withdraw` + `kind=claim_existing` → `ReleaseMooring(app.mooring_id)`.
  - `assign`: `point`/`claim_box` → `CreateMooring(point, status=assigned, owner=app.user_id, label="")` → `SetApplicationMooring`; `claim_existing` → `AssignExistingMooring(app.mooring_id, app.user_id)`.
  - `SetApplicationStatus` + `InsertApplicationEvent`. Email applicant on approve/reject/assign (post-commit).
- [ ] **Step 4: run → PASS; commit** `feat(applications): withdraw + admin transitions with mooring effects + events`

### Task D2: emails

**Files:** `backend/internal/applications/email.go`.
- [ ] **Step 1:** compose `submitted`, `approved`, `rejected`, `assigned` bodies via
  the `auth.Mailer` interface. **No token minting inside apply** — for a newly-created
  unclaimed account the `submitted` email simply points the applicant at
  `<scheme>://<host>/reset` ("set a password to track your application"), which is the
  existing route that triggers `RequestSetPassword`. The service's link dep is a plain
  `ResetLink func(host string) string` (returns `scheme://host/reset`), distinct from
  auth's 3-arg token `LinkBuilder`. Best-effort send (log on failure). **Commit**
  `feat(applications): applicant email notifications`

---

## Phase E — OpenAPI + handlers

### Task E1: contract
- [ ] **Step 1:** schemas — `ApplyRequest` (`kind`, `point?:object`, `claimBoxId?`, `mooringId?`, `note?`, `applicant?:{email,displayName}`), `Application` (`id,kind,status,note,createdAt,point?,mooringId?`), `QueueApplication` (+ `applicantEmail/Name`), `TransitionRequest` (`note?`), `ApplyResult` (`id`,`status`) or `Application`. Paths: `POST /applications`, `POST /applications/{id}/withdraw`, `GET /applications/mine`, `GET /admin/applications`, `POST /admin/applications/{id}/{start-review|approve|reject|assign}`. `422` on invalid placement (include reasons), `409` on illegal transition / unavailable mooring.
- [ ] **Step 2:** regenerate Go + TS; build (handlers next). **Commit** `feat(api): OpenAPI mooring-application endpoints; regen`

### Task E2: handlers + wiring
**Files:** `application_handlers.go`; modify `server.go` (+`*applications.Service`), `router.go`, `cmd/server/main.go`.
- [ ] **Step 1:** `POST /applications` (public; tenant from ctx; authed identity → AuthedUserID else applicant email; map `ErrInvalidPlacement`→422+reasons, `ErrMooringUnavailable`→409). `Withdraw`/`mine` require auth (own). Admin queue + transitions under `RequireAdmin`; map `ErrIllegalTransition`→409. Build `applications.NewService(store, mailer, link)` in `main.go` (reuse the same mailer + scheme/host link builder as auth); pass to `NewServer`. Mount routes (public under `RequireTenant`, admin under `RequireAdmin`). Update the 4 `NewServer` call sites (main + 3 tests).
- [ ] **Step 2:** build + vet. **Commit** `feat(api): application apply/withdraw/mine + admin queue/transition handlers`

---

## Phase F — API e2e

### Task F1: full lifecycle e2e
**Files:** `backend/internal/api/application_e2e_test.go` (reuse `setupMapAPI` pattern: tenant + admin user + boundary/mooring seeded).
- [ ] **Step 1:** anonymous `POST /applications` (point, valid) → 200 + status submitted; admin `GET /admin/applications` shows it; `approve` then `assign` → 204s; `GET /map` now shows a new `assigned` mooring at the point. Also: invalid point → 422 with reasons; `claim_existing` double-submit → 409; a `user` calling an admin transition → 403; apex `POST /applications` → 404.
- [ ] **Step 2:** full suite `cd backend && HARBOR_TEST_DATABASE_URL=... go test ./... -timeout 300s` → PASS. **Commit** `test(api): mooring-application lifecycle e2e`

---

## Phase G — Web

### Task G1: apply flow on the map
**Files:** modify `web/src/pages/Harbor.tsx`; create `web/src/map/ApplyPanel.tsx`.
- [ ] **Step 1:** "Get a mooring" enables apply mode. Clicking open water sets a candidate point → live `POST /moorings/validate` → show valid/reasons; clicking an `available` mooring selects claim-existing; clicking inside a claim box sets claim_box + point. `ApplyPanel` shows the target + validity + (if not signed in) email/name fields + optional note + Submit (`POST /applications`). On success show a confirmation ("check your email to track it"). Wire map click handlers via the MapView map instance (lift a small `onMapClick`/selection callback, or render apply UI in Harbor with a ref to the map).
- [ ] **Step 2:** `pnpm --filter web exec tsc -b` + build. **Commit** `feat(web): map apply flow (point / claim-existing / claim-box) with live validation`

### Task G2: my-applications + admin queue
**Files:** `web/src/pages/MyApplications.tsx`, `web/src/pages/AdminApplications.tsx`; `App.tsx` (+routes, `/applications` authed, `/admin/applications` RequireAdmin); link them from the Harbor overlay.
- [ ] **Step 1:** `MyApplications` lists `GET /applications/mine` with status badges. `AdminApplications` lists `GET /admin/applications`, with start-review/approve/reject/assign buttons (note field) calling the transition endpoints, refreshing on action.
- [ ] **Step 2:** typecheck + build. **Commit** `feat(web): my-applications view + admin review queue`

---

## Phase H — Docs + gate

### Task H1: docs
- [ ] CLAUDE.md: add an "Applications / lifecycle" section (state machine, the three apply paths, seamless apply, mooring-status interplay, events/audit table, endpoints); flip the roadmap "Moorings UX apply flow" + "Application lifecycle" to done; note the "Get a mooring" CTA is now live. README: a short "Applying for a mooring" note. **Commit** `docs: applications + lifecycle (CLAUDE.md, README)`

### Task H2: full verification gate
- [ ] **Step 1:** `cd backend && go vet ./... && HARBOR_TEST_DATABASE_URL=... go test ./... -timeout 300s` → PASS.
- [ ] **Step 2:** `pnpm --filter @harbor/core build && pnpm --filter web build` → clean.
- [ ] **Step 3:** contract drift — `go generate ./... && git diff --exit-code internal/api/gen.go`; `pnpm gen:ts && git diff --exit-code packages/core/src/generated/schema.ts` → no diff.
- [ ] **Step 4: live smoke** — `harbor start`; on `provincetown.localhost:5173` use "Get a mooring", drop a valid point, submit with an email; sign in as admin, open `/admin/applications`, approve + assign; reload the map → the new mooring shows occupied. Grab the applicant email link from `harbor logs`.
- [ ] **Step 5: finish** — invoke **superpowers:finishing-a-development-branch**.

---

## Done =
- State machine unit-tested; Submit is atomic; double-claim guarded; transitions apply correct mooring effects + write events.
- Anonymous apply creates an unclaimed account + emails a claim link; admin queue drives approve→assign; assigned moorings appear on `/map`.
- OpenAPI generates both ends with no drift; CLAUDE.md/README current.
