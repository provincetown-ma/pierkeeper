# Permit Waitlists — Slice 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A per-permit-type FIFO waitlist with the offer/accept/decline cycle: full types auto-waitlist new applicants; the HM offers the open spot to the top; the applicant accepts (→ granted) or declines (stay-with-position-preserved or leave) and the system auto-advances to the next.

**Architecture:** Extend the Slice 1 lifecycle (`internal/applications`, `permit_applications`, `permit_types`). Add statuses `waitlisted` + `offered`, a per-type `waitlist_open` flag, and a `waitlisted_at` FIFO timestamp. Position is computed (rank by `waitlisted_at`). The decline→auto-advance and accept→grant all run in one `WithTenantTx`. No fees (Slice 3).

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate, PostGIS), OpenAPI-first (oapi-codegen v2.7.0 + openapi-typescript), React+Vite+TS.

**Spec:** `docs/superpowers/specs/2026-06-05-waitlists-slice2-design.md`

---

## Conventions (every task)

- **Backend tests:** `cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s` (pg17+PostGIS on :5433).
- **Codegen:** `export PATH="$PATH:$(go env GOPATH)/bin" && make generate` (oapi-codegen v2.7.0 — never hand-edit `internal/api/gen.go` / `packages/core/src/generated/schema.ts`; re-running codegen must leave `git diff` clean). sqlc: edit `queries/*.sql`, `sqlc generate`.
- **Frontend:** `pnpm --filter web build`.
- Tenant-scoped DB work runs inside `store.WithTenantTx`. Commit after each task; message trailer:
  `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- Branch: `waitlists-slice2` off master. The Slice-1 application/mooring e2e suite staying green is the gate.

## Status vocabulary reminder (Slice 1, do not break)
- **Application** statuses: `submitted, under_review, approved, proposed, granted, rejected, withdrawn` (this slice ADDS `waitlisted`, `offered`). Constraint name: `permit_applications_status_check`.
- **Mooring** status `moorings.status='assigned'` is a SEPARATE enum — never touch it.
- `offered` (waitlist turn) is DISTINCT from `proposed` (counter-proposal of a location). Keep their accept/decline actions separate.

## File map
| File | Responsibility |
|---|---|
| `backend/migrations/0026_waitlists.{up,down}.sql`, `sqlc.yaml` | columns + status CHECK + index |
| `backend/queries/applications.sql` | waitlisted_at writes; widen create/transition; the `submitted`-or-`waitlisted` create |
| `backend/queries/waitlist.sql` (new) | position query, waitlist read, next-to-offer, waitlist size |
| `backend/internal/applications/statemachine.go` | new statuses + transitions |
| `backend/internal/applications/waitlist.go` (new) | Waitlist/Offer/Accept/Decline + auto-advance + position |
| `backend/internal/applications/service.go` | auto-waitlist in Submit; DTOs gain waitlistPosition/Size |
| `backend/internal/applications/email.go` | waitlisted/offer emails |
| `backend/internal/permits/service.go` | `SetWaitlistOpen` toggle + `waitlist_open` in reads |
| `openapi/openapi.yaml`, `internal/api/*`, `router.go` | endpoints |
| `web/src/pages/{MyApplications,AdminApplications,AdminPermitTypes}.tsx` | boater + HM UI |
| `CLAUDE.md` | Applications section: waitlist + offer cycle |

---

## Phase A — Schema + state machine

### Task A1: Migration 0026 + statuses

**Files:** create `backend/migrations/0026_waitlists.{up,down}.sql`; modify `backend/sqlc.yaml`, `backend/internal/applications/statemachine.go`.

- [ ] **Step 1 — up migration:**
```sql
-- Slice 2: per-type waitlist + offer cycle.
ALTER TABLE permit_types ADD COLUMN waitlist_open boolean NOT NULL DEFAULT false;
ALTER TABLE permit_applications ADD COLUMN waitlisted_at timestamptz;
CREATE INDEX idx_permit_applications_waitlist ON permit_applications (permit_type_id, waitlisted_at);
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_status_check;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','granted','rejected','withdrawn','proposed','waitlisted','offered'));
```
- [ ] **Step 2 — down migration** (collapse new statuses in BOTH status + events before restoring the narrower CHECK):
```sql
UPDATE permit_applications SET status = 'under_review' WHERE status IN ('waitlisted','offered');
UPDATE permit_application_events SET to_status   = 'under_review' WHERE to_status   IN ('waitlisted','offered');
UPDATE permit_application_events SET from_status = 'under_review' WHERE from_status IN ('waitlisted','offered');
ALTER TABLE permit_applications DROP CONSTRAINT permit_applications_status_check;
ALTER TABLE permit_applications ADD CONSTRAINT permit_applications_status_check
  CHECK (status IN ('submitted','under_review','approved','granted','rejected','withdrawn','proposed'));
DROP INDEX IF EXISTS idx_permit_applications_waitlist;
ALTER TABLE permit_applications DROP COLUMN waitlisted_at;
ALTER TABLE permit_types DROP COLUMN waitlist_open;
```
- [ ] **Step 3** — add `- "migrations/0026_waitlists.up.sql"` to `backend/sqlc.yaml` (after 0025).
- [ ] **Step 4** — in `statemachine.go` add consts `StatusWaitlisted = "waitlisted"`, `StatusOffered = "offered"`, and extend `allowed`:
```go
StatusSubmitted:   { ...existing..., StatusWaitlisted: true },
StatusUnderReview: { ...existing..., StatusWaitlisted: true },
StatusWaitlisted:  {StatusOffered: true, StatusUnderReview: true, StatusRejected: true, StatusWithdrawn: true},
StatusOffered:     {StatusGranted: true, StatusApproved: true, StatusWaitlisted: true, StatusWithdrawn: true},
```
(`offered → granted` non-mooring accept; `offered → approved` mooring accept; `offered → waitlisted` decline-stay; `offered → withdrawn` decline-leave.)
- [ ] **Step 5** — add lifecycle unit tests in `statemachine_test.go` for the new legal/illegal transitions; `sqlc generate`; `go build ./...`.
- [ ] **Step 6** — full suite green (the new columns don't break Slice 1). **Verify the down migration round-trips** (reuse the `internal/db`/`internal/platform` migrate-runner pattern from `TestMigration0025DownIsReversible`: up→Steps(-1)→Steps(1) no error). Commit: `feat(waitlists): migration 0026 + waitlisted/offered statuses`.

---

## Phase B — Backend waitlist mechanics

### Task B1: Auto-waitlist on submit + waitlisted_at

**Files:** `backend/queries/applications.sql`, `internal/applications/service.go`, `internal/permits/service.go` (expose `waitlist_open` on the type lookup), `email.go`.

- [ ] **Step 1** — extend the permit-type lookup used in `Submit` (`GetActivePermitType`/`GetMooringPermitTypeID`) to also return `waitlist_open` (or add a tiny `GetPermitTypeWaitlistOpen`). `sqlc generate`.
- [ ] **Step 2** — `CreateApplication` query: it does **not** currently set `status` — it relies on the column default (`status NOT NULL DEFAULT 'submitted'`). Add `status` + `waitlisted_at` to the INSERT column list + params. In `Submit`: if the resolved type's `waitlist_open` is true, pass `status='waitlisted', waitlisted_at=now()` and write the initial event with `to_status='waitlisted'` (from NULL); else `status='submitted', waitlisted_at=NULL` (existing event). (Mooring spatial validation still runs either way.)
- [ ] **Step 3 (TDD)** — e2e in a new `internal/api/waitlist_e2e_test.go`. To open a type's waitlist **without** depending on B3's toggle endpoint, set the flag directly via the test's **superuser DB pool** (`UPDATE permit_types SET waitlist_open=true WHERE id=$1` — the e2e harness already has a superuser pool, see how other e2e tests get one). Then a new application for that type comes back `waitlisted` (not submitted); a new application for a *different* (closed) type still comes back `submitted`. Keep it minimal; full position assertions come in B2. (B3 later adds the proper toggle endpoint + UI; B1 must not depend on it.)
- [ ] **Step 4** — waitlisted confirmation email names the type + (best-effort) position. Full suite green. Commit: `feat(waitlists): auto-waitlist new applications when a type's waitlist is open`.

### Task B2: Position query + HM Waitlist/Offer + applicant Accept/Decline + auto-advance

**Files:** `backend/queries/waitlist.sql` (new), `internal/applications/waitlist.go` (new), `service.go` (DTOs), OpenAPI, handlers, `router.go`.

- [ ] **Step 1 — `queries/waitlist.sql`:**
  - `WaitlistPosition :one` — given an application id, return its `position` (rank by waitlisted_at within its permit_type among status in waitlisted/offered) and `size` (count of those). e.g.
    ```sql
    WITH ranked AS (
      SELECT id, rank() OVER (PARTITION BY permit_type_id ORDER BY waitlisted_at) AS pos,
             count(*) OVER (PARTITION BY permit_type_id) AS sz
      FROM permit_applications
      WHERE status IN ('waitlisted','offered') AND permit_type_id =
            (SELECT permit_type_id FROM permit_applications WHERE id = $1))
    SELECT pos, sz FROM ranked WHERE id = $1;
    ```
  - `NextWaitlisted :one` — the top `waitlisted` (not offered) application for a permit type by `waitlisted_at` (for auto-advance): `... WHERE permit_type_id=$1 AND status='waitlisted' ORDER BY waitlisted_at LIMIT 1` (consider `FOR UPDATE SKIP LOCKED` for race safety).
  - `ListWaitlistForType :many` — ordered (position, application + applicant) for the admin waitlist view.
  - `sqlc generate`.
- [ ] **Step 2 — `internal/applications/waitlist.go`** (all inside `WithTenantTx`, all write an event):
  - `Waitlist(ctx, tid, appID, admin)` — `submitted|under_review → waitlisted`; set `waitlisted_at=now()`; set the type's `waitlist_open=true`. (No retroactive sweep of other submitted apps.)
  - `Offer(ctx, tid, appID, admin)` — `waitlisted → offered`; email "a spot is available — accept/decline".
  - `OfferNext(ctx, tid, permitTypeID, admin)` — find `NextWaitlisted`, `Offer` it (no-op if none).
  - `AcceptOffer(ctx, tid, appID, userID)` — owner-only (`ErrNotOwner`→403). Read the type's `spatial_mode` via `GetPermitTypeGrantInfo`: `mooring` → `offered → approved`; else `offered → granted` reusing the Slice-1 grant path (`grantPermit`). Event + email.
  - `DeclineOffer(ctx, tid, appID, userID, stay bool)` — owner-only. `stay` → `offered → waitlisted` (DO NOT change `waitlisted_at`); else `offered → withdrawn`. **Then auto-advance:** `OfferNext(permitTypeID)` in the SAME tx.
- [ ] **Step 3 — DTOs:** `Application`/`QueueApplication` gain `waitlistPosition *int` + `waitlistSize *int`, populated (via `WaitlistPosition`) only when status ∈ {waitlisted, offered}.
- [ ] **Step 4 — OpenAPI + endpoints:**
  - Admin: `POST /admin/applications/{id}/waitlist`, `POST /admin/applications/{id}/offer`, `POST /admin/permit-types/{id}/offer-next` (or `/admin/applications/{id}/offer` is enough; include `offer-next` for the "offer top" button), `GET /admin/waitlist` (query `permitTypeId`).
  - Applicant: `POST /applications/{id}/accept-offer`, `POST /applications/{id}/decline-offer` `{stay: boolean}`.
  - Add `waitlistPosition`/`waitlistSize` to the Application/QueueApplication schemas. Regenerate Go+TS.
- [ ] **Step 5 (TDD) — e2e** (`waitlist_e2e_test.go`): open a type's waitlist; two users apply → positions 1 and 2 (assert via `/applications/mine` `waitlistPosition`). HM `offer-next` → top becomes `offered`. Applicant 1 declines-stay → still `waitlisted` at position 1 (waitlisted_at preserved) AND applicant 2... wait: decline-stay re-waitlists #1 and auto-advances to the next `waitlisted` (which is #2 by FIFO since #1 kept its older timestamp) — assert #2 is now `offered`. Then applicant 2 accepts → granted; #1 shifts to position 1. Separately: decline-leave → withdrawn + next auto-offered + size shrinks. Non-owner accept/decline → 403. Slice-1 flows stay green.
- [ ] **Step 6** — full suite green. Commit: `feat(waitlists): position + HM waitlist/offer + applicant accept/decline + auto-advance`.

### Task B3: Waitlist-open toggle (permit type)

**Files:** OpenAPI, `internal/permits/service.go`, handlers, `router.go`; `permit_types` reads include `waitlist_open`.

- [ ] **Step 1** — `internal/permits` `SetWaitlistOpen(ctx, tid, permitTypeID, open bool)` (via `WithTenantTx`); add `waitlist_open` to the `PermitType` DTO + the `ListPermitTypes`/`ListApplyPermitTypes` reads (so the builder shows it and the apply read can reflect it). Add an `UpdatePermitTypeWaitlistOpen` query or fold into the existing update.
- [ ] **Step 2 — OpenAPI** — `POST /admin/permit-types/{id}/waitlist-open` `{open: boolean}`; add `waitlistOpen` to the `PermitType` schema (+ ApplyPermitType if useful). Regenerate.
- [ ] **Step 3 (TDD)** — e2e: toggling open then a new application auto-waitlists; toggling closed → new applications go to `submitted` again. (Reuse B1/B2 helpers.) Full suite green. Commit: `feat(waitlists): open/close a permit type's waitlist`.

---

## Phase C — Web

### Task C1: Boater waitlist UI (`/applications`)

**Files:** `web/src/pages/MyApplications.tsx`.

- [ ] **Step 1** — for `waitlisted` apps show "Waitlisted — #{waitlistPosition} of {waitlistSize} ({permitTypeName})". For `offered` apps show a highlighted card with **Accept**, **Decline (stay on list)**, **Decline (remove me)** → `POST /applications/{id}/accept-offer` / `decline-offer {stay:true|false}`; refresh on success; mooring accept shows "the harbormaster will finalize your mooring", non-mooring accept shows granted confirmation.
- [ ] **Step 2** — `pnpm --filter web build`; commit: `feat(web): boater waitlist position + offer accept/decline`.

### Task C2: HM waitlist UI (`/admin/applications` + builder toggle)

**Files:** `web/src/pages/AdminApplications.tsx`, `web/src/pages/AdminPermitTypes.tsx`.

- [ ] **Step 1 — queue:** add a **Waitlist** action on `submitted`/`under_review` apps (`POST …/{id}/waitlist`). For `offered` apps show "awaiting applicant response". Add a **Waitlist** view: per type with an open waitlist, fetch `GET /admin/waitlist?permitTypeId=` and show the ordered list (position, applicant, status) with an **Offer to next** button (`POST /admin/permit-types/{id}/offer-next`).
- [ ] **Step 2 — builder toggle:** in `AdminPermitTypes.tsx` add an **Open waitlist** toggle per type (`POST /admin/permit-types/{id}/waitlist-open {open}`), reflecting `waitlistOpen`.
- [ ] **Step 3** — `pnpm --filter web build`; commit: `feat(web): HM waitlist view, offer-to-next, open/close toggle`.

---

## Phase D — Docs + ship

### Task D1: CLAUDE.md + full gate + ship

- [ ] **Step 1** — update `CLAUDE.md` Applications section: the waitlist + offer cycle (statuses `waitlisted`/`offered`, `waitlist_open`, `waitlisted_at`, FIFO position, auto-join, offer→accept/decline-stay/decline-leave→auto-advance, mooring-accept→approved, endpoints, web). Note Slice 3 (fee) remains.
- [ ] **Step 2 — full gate:**
  ```
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  cd .. && pnpm --filter web build && export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code
  ```
- [ ] **Step 3** — superpowers:finishing-a-development-branch: merge `waitlists-slice2` → master, push (deploy runs migration 0026), verify live (apex health 200; `/api/v1/admin/waitlist` unauth → 401).

## Definition of done (spec §11)
With a type's waitlist open, a new application auto-waitlists and the boater sees its position; the HM offers the top; accepting grants (mooring via workspace→approved, others direct); declining preserves the position (stay) or removes the applicant (leave) and auto-offers the next; FIFO shifts correctly — all while Slice-1 flows + the mooring suite stay green. CLAUDE.md updated.
