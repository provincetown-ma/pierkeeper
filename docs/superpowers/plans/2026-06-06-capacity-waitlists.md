# Capacity-driven Waitlists — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Per permit type, the HM sets a **capacity** (unlimited / fixed N / inventory-of-spots) and a **waitlist policy** (none / always / when-full) with a fee and an auto-or-manual offer choice; new applications sell, waitlist, or are turned away ("sold out") accordingly; revoking a permit frees a slot.

**Architecture:** Replace `permit_types.waitlist_open` (bool) with `waitlist_mode` + `capacity_mode` + `capacity` + `waitlist_auto_offer`. The capacity is computed server-side (active permits for fixed; taken spots for inventory). **Sequencing keeps `waitlist_open` until the end:** add the new columns + migrate readers across tasks, then drop the old column last — so every task stays green.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate, PostGIS), OpenAPI-first (oapi-codegen v2.7.0 + openapi-typescript), React+Vite+TS.

**Spec:** `docs/superpowers/specs/2026-06-06-capacity-waitlists-design.md`

---

## Conventions (every task)
- **Backend tests:** `cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s` (pg17+PostGIS on :5433).
- **Codegen:** `export PATH="$PATH:$(go env GOPATH)/bin" && make generate` (v2.7.0; never hand-edit `internal/api/gen.go` / `packages/core/src/generated/schema.ts`; re-running codegen must leave `git diff` clean). sqlc: edit `queries/*.sql`, `sqlc generate`. **Run `gofmt -w` on touched .go files.**
- **Frontend:** `pnpm --filter web build`. Money = integer cents. Commit after each task; trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Branch `capacity-waitlists` off master. Slices 1–3 + the mooring suite staying green is the gate.
- **Status vocab:** application statuses include `waitlisted`/`offered` (Slice 2); `permits.status` includes `active|expired|revoked` (Slice 1). `moorings.status='assigned'` is a separate enum — never touch.

> **Transitional note:** `waitlist_open` is kept (deprecated) through Phases A–C and dropped in D1. The frontend will not compile against the new contract until C1 reworks the builder; only the web tasks (C) run `pnpm build`, so that's expected.

## File map
| File | Responsibility |
|---|---|
| `backend/migrations/0028_capacity_waitlists.{up,down}.sql` | add 4 cols + backfill (keep waitlist_open) |
| `backend/migrations/0029_drop_waitlist_open.{up,down}.sql` (D1) | drop waitlist_open |
| `backend/queries/{permit_types,applications,granted_permits,waitlist}.sql` | new cols, counts, NextAvailableSpot |
| `backend/internal/permits/service.go` | new fields + availability/count helpers |
| `backend/internal/applications/{service,waitlist}.go` | capacity-driven submit, ErrSoldOut, revoke, grant auto-assign spot |
| `openapi/openapi.yaml`, `internal/api/*`, `router.go` | endpoints |
| `web/src/pages/{AdminPermitTypes,Apply,AdminApplications}.tsx` | capacity/waitlist form, availability CTAs, revoke |
| `CLAUDE.md` | waitlist section rewrite |

---

## Phase A — backend foundation

### Task A1: Migration 0028 (add columns) + plumb new fields through the catalog

**Files:** `backend/migrations/0028_capacity_waitlists.{up,down}.sql`, `sqlc.yaml`, `backend/queries/permit_types.sql`, `backend/internal/permits/service.go`, `openapi/openapi.yaml`, `backend/internal/api/permit_handlers.go`.

- [ ] **Step 1 — up migration** (ADD columns + backfill; **keep `waitlist_open`**):
```sql
-- Capacity-driven waitlists: richer per-type policy. waitlist_open is kept (deprecated)
-- and dropped in a later migration once all readers move to waitlist_mode.
ALTER TABLE permit_types
  ADD COLUMN waitlist_mode        text NOT NULL DEFAULT 'none'
    CHECK (waitlist_mode IN ('none','always','when_full')),
  ADD COLUMN capacity_mode        text NOT NULL DEFAULT 'unlimited'
    CHECK (capacity_mode IN ('unlimited','fixed','inventory')),
  ADD COLUMN capacity             integer NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  ADD COLUMN waitlist_auto_offer  boolean NOT NULL DEFAULT false;
UPDATE permit_types SET waitlist_mode = 'always' WHERE waitlist_open = true;
-- (waitlist_open=false rows keep waitlist_mode='none', capacity_mode='unlimited' defaults)
```
- [ ] **Step 2 — down migration:** drop the four columns (waitlist_open is still present, so no restore needed).
- [ ] **Step 3** — add `0028_capacity_waitlists.up.sql` to `sqlc.yaml` after 0027.
- [ ] **Step 4 — `queries/permit_types.sql`:** add `waitlist_mode, capacity_mode, capacity, waitlist_auto_offer` to the `ListPermitTypes` SELECT, the `CreatePermitType` INSERT, and `UpdatePermitType` (COALESCE `sqlc.narg`). Leave `waitlist_open` in place for now. `sqlc generate`.
- [ ] **Step 5 — permits service:** add `WaitlistMode, CapacityMode string; Capacity int; WaitlistAutoOffer bool` to the `PermitType` DTO + `CreateInput` (+ `UpdateInput` pointers for the partial-update ones). Map them in List/Create/Update. Keep `WaitlistOpen` for now.
- [ ] **Step 6 — OpenAPI:** add `waitlistMode` (enum none/always/when_full), `capacityMode` (enum unlimited/fixed/inventory), `capacity` (int), `waitlistAutoOffer` (bool) to `PermitType` + `PermitTypeInput`. Keep `waitlistOpen`. Regenerate. Map in `permitTypeToAPI` + the create/update handlers; **validate** in the handler: `when_full ⇒ capacityMode ∈ {fixed,inventory}`; `inventory ⇒ spatialMode='spots'`; `fixed ⇒ capacity ≥ 1` (else 400).
- [ ] **Step 7 (TDD) — e2e** (`permit_types_e2e_test.go`): create a type with `waitlistMode=when_full, capacityMode=fixed, capacity=10, waitlistAutoOffer=true` → readback shows them; update changes them; invalid combos (when_full+unlimited, inventory on non-spots, fixed+capacity 0) → 400.
- [ ] **Step 8** — reversibility test: add `TestMigration0028DownIsReversible` to `backend/internal/platform/seed_mooring_test.go` (package `platform_test`, the established template: `testutil.RequirePostgis`, `m.Migrate(28)` then `m.Steps(-1)` then re-apply). 0028 only adds columns (no rows to collapse) so mirror the simpler `TestMigration0027DownIsReversible` shape. Full suite green. Commit: `feat(permits): capacity + waitlist-policy fields on permit types (migration 0028)`.

### Task A2: Capacity-driven submit + ErrSoldOut

**Files:** `backend/queries/{granted_permits,permit_types}.sql` (count queries), `backend/internal/applications/service.go` (Submit + ErrSoldOut), `backend/internal/applications/waitlist.go` (Waitlist action → always), `openapi/openapi.yaml`, handlers.

- [ ] **Step 1 — count queries** (add to `granted_permits.sql` or `permit_types.sql`):
  - `CountActivePermitsForType :one` — `SELECT COUNT(*) FROM permits WHERE permit_type_id=$1 AND status='active'`.
  - `CountSpotsForType :one` — `SELECT COUNT(*) FROM permit_spots WHERE permit_type_id=$1`.
  - `CountTakenSpotsForType :one` — `SELECT COUNT(*) FROM permit_spots ps WHERE ps.permit_type_id=$1 AND EXISTS (SELECT 1 FROM permits pm WHERE pm.permit_spot_id=ps.id AND pm.status='active')`.
  - Add `waitlist_mode, capacity_mode, capacity` to the `GetActivePermitType` SELECT (and the mooring fallback lookup). You MAY drop `waitlist_open` from **this** query, since Submit (Step 4) no longer reads `pt.WaitlistOpen`; the column stays referenced by `ListPermitTypes`/`SetPermitTypeWaitlistOpen` until D1, so it still compiles. `sqlc generate`.
- [ ] **Step 2 — capacity helper** in `service.go` (computed inside the submit tx):
  `func permitTypeFull(ctx, q, typeID uuid.UUID, capacityMode string, capacity int) (bool, error)`:
  `unlimited`→false; `fixed`→ `CountActivePermitsForType >= capacity`; `inventory`→ `CountTakenSpotsForType >= CountSpotsForType`.
- [ ] **Step 3 — ErrSoldOut sentinel** (`service.go` error block) + map it to **409** in the apply handler; add the **409** response to `POST /applications` in OpenAPI; regenerate.
- [ ] **Step 4 — rewrite Submit's decision.** Replace the `waitlistOpen` logic: load `waitlist_mode/capacity_mode/capacity`; compute `full := permitTypeFull(...)`. Then:
  `always`→ waitlisted=true; `when_full`→ waitlisted=full; `none`→ if full return `ErrSoldOut` else normal. Waitlist-fee (Slice 3) only when waitlisted. (Keep the spatial/field validation; a waitlisted spots app when full has no chosen spot — allow nil `permitSpotId` on the waitlisted path.)
- [ ] **Step 5 — repoint the HM `Waitlist` action.** In `waitlist.go`, `OpenWaitlistForApplication` (which set `waitlist_open=true`) now sets `waitlist_mode='always'` for the application's type. (Update that query.)
- [ ] **Step 5b — fix the existing `waitlist_e2e_test.go`.** `backend/internal/api/waitlist_e2e_test.go` has ~16 references that drive the (soon-removed) `POST /admin/permit-types/{id}/waitlist-open` endpoint and assert the `waitlistOpen` JSON field. Rewrite it now to enable the waitlist via the new model — either the HM `Waitlist` action (Step 5, sets `waitlist_mode='always'`) or `PUT /admin/permit-types/{id}` with `waitlistMode:'always'` — and assert `waitlistMode` instead of `waitlistOpen`. Its scenarios assume an **unlimited** capacity so `always` waitlists every application — preserve that (`capacityMode:'unlimited'`). The suite must stay green; this keeps the grep gate in D1 clean.
- [ ] **Step 6 (TDD) — e2e** `internal/api/capacity_e2e_test.go`: `none`+`fixed cap 1`: grant 1 → a 2nd application → **409 sold-out**. `when_full`+`fixed cap 1`: 1st app normal/grantable; after granting, the next app auto-`waitlisted`. `always`: every app waitlisted. `unlimited`: never full. `inventory` (spots type, 2 spots): both taken → next app waitlisted (when_full) / 409 (none). Use superuser pool / the catalog API to configure types.
- [ ] **Step 7** — full suite green; commit: `feat(permits): capacity-driven submit (sell / waitlist / sold-out)`.

---

## Phase B — revoke + availability

### Task B1: Revoke + auto/manual offer + grant auto-assign spot

**Files:** `backend/queries/{granted_permits}.sql` (revoke, NextAvailableSpot), `backend/internal/applications/{waitlist,permits,service}.go`, `openapi/openapi.yaml`, handlers, `router.go`.

- [ ] **Step 1 — queries:** `RevokePermit :exec` — `UPDATE permits SET status='revoked' WHERE id=$1 AND status='active'` (returns nothing; guard active). `GetPermitForRevoke :one` — fetch the permit's `permit_type_id` (+ tenant) so the handler can decide auto-offer. `NextAvailableSpot :one` — `SELECT id FROM permit_spots WHERE permit_type_id=$1 AND NOT EXISTS (SELECT 1 FROM permits WHERE permit_spot_id=permit_spots.id AND status='active') ORDER BY created_at LIMIT 1`. `sqlc generate`.
- [ ] **Step 2 — Revoke service method** (`internal/applications`): `RevokePermit(ctx, tid, permitID, admin)` in one `WithTenantTx`: revoke the permit; load its type's `waitlist_auto_offer`; if true, `OfferNext(permitTypeID)` (reuse Slice 2). Event/audit optional.
- [ ] **Step 3 — grant auto-assign spot.** In `transition`'s `spatialSpots` branch (`service.go` ~line 642-654, which today returns `ErrBadRequest` (400) when `!app.PermitSpotID.Valid`): if the app has no chosen spot, call `NextAvailableSpot(permitTypeID)`; if found, use it; if none available, return `ErrInvalidPlacement` (422 — verify the grant route's handler maps `ErrInvalidPlacement → 422`, as the submit route does). **`grantPermit` (`permits.go`) takes no spot param — it reads `app.PermitSpotID` directly (passes it to `CreatePermit`).** Add a `spotID *uuid.UUID` (or `pgtype.UUID`) parameter to `grantPermit`, defaulting to `app.PermitSpotID`, and pass the `NextAvailableSpot` result on the auto-assign path so the chosen spot actually reaches `CreatePermit`. (Don't just rely on `app.PermitSpotID`, which is null here.)
- [ ] **Step 4 — endpoint:** `POST /admin/permits/{id}/revoke` (RequireAdmin) → 204. Handler calls `RevokePermit`. Regenerate, wire `router.go`.
- [ ] **Step 5 (TDD) — e2e:** grant a `fixed cap 1` permit → revoke it → a new application can be granted again (slot freed). For a `waitlist_auto_offer=true` type with a waiting applicant: revoke → the top becomes `offered`. For `false`: revoke → top stays `waitlisted`. Grant a waitlisted spots app (no chosen spot) → it gets an available spot.
- [ ] **Step 6** — full suite green; commit: `feat(permits): revoke permit frees a slot (+ auto-offer); grant auto-assigns a spot to waitlisted apps`.

### Task B2: Availability reads (boater + HM)

**Files:** `backend/queries/permit_types.sql`, `internal/permits/service.go`, `openapi/openapi.yaml`, handlers.

- [ ] **Step 1 — `GET /apply/permit-types`** gains per active type: `waitlistMode`, `capacityMode`, computed `available` (int, nullable for unlimited), `soldOut` (bool), and `state` (`open|waitlist|closed`): full + waitlist policy(always/when_full)→`waitlist`; full + none→`closed`; else `open`. (Compute via the count helpers from A2; reuse.) Add to the `ApplyPermitType` schema.
- [ ] **Step 2 — `GET /admin/permit-types`** gains per type: `sold` (int), `capacity` (int, null=unlimited), `waitlistCount` (count of `waitlisted`+`offered` apps for the type). Add a `CountWaitlistedForType :one` query. Add fields to `PermitType` schema.
- [ ] **Step 3** — regenerate; map in the handlers/service. **(These are computed — N extra counts per type; acceptable for catalog sizes.)**
- [ ] **Step 4 (TDD) — e2e:** apply read shows `state=closed`/`soldOut` for a full `none` type, `state=waitlist` for a full `when_full` type, `state=open` otherwise; admin read shows correct `sold`/`capacity`/`waitlistCount`. Full suite green. Commit: `feat(permits): availability on apply read + sold/waiting counts on admin permit-types`.

---

## Phase C — web

### Task C1: Builder Capacity & Waitlist section

**Files:** `web/src/pages/AdminPermitTypes.tsx`.

- [ ] **Step 1** — replace the per-row "Open waitlist" checkbox with a **Capacity & waitlist** section in the create/edit form, driven by the new fields:
  - **Capacity:** radio Unlimited / Fixed number `[N]` / Limited to spots created (the spots option only rendered when `spatialMode==='spots'`). Sets `capacityMode` (+`capacity`).
  - **Allow waitlist?** checkbox: unchecked → `waitlistMode='none'`. Checked **reveals** (hidden otherwise): *Start the waitlist* radio Immediately(`always`) / Only when full(`when_full`); *Waitlist fee* `[$]` (existing `waitlistFeeCents`); *When a spot frees* radio I'll offer manually / Offer automatically (`waitlistAutoOffer`).
  - Client validation mirrors the server (when-full needs fixed/inventory capacity; show inline error). Send `waitlistMode/capacityMode/capacity/waitlistAutoOffer` in the create/update body; stop sending `waitlistOpen`.
  - List rows show "**X of N sold · Y waiting**" (from `sold`/`capacity`/`waitlistCount`; "X sold" when unlimited).
- [ ] **Step 2** — `pnpm --filter web build` (this is where the contract change is reconciled — must pass). Commit: `feat(web): permit-type Capacity & Waitlist builder section`.

### Task C2: Apply availability CTAs + admin revoke

**Files:** `web/src/pages/Apply.tsx`, `web/src/pages/AdminApplications.tsx`.

- [ ] **Step 1 — Apply page:** per type's `state`, render the CTA: `open`→ **Apply** (+ "N available" if finite); `waitlist`→ **Join the waitlist**; `closed`→ **Sold out** (disabled, no form). A closed type can't be applied to.
- [ ] **Step 2 — admin Revoke:** in the granted-permits list (`AdminApplications` `GrantedPermits`), add a **Revoke** button on an `active` permit → `POST /admin/permits/{id}/revoke`, refresh. (Keep the existing "Offer to next".)
- [ ] **Step 3 — migrate `AdminApplications.tsx` off `waitlistOpen`.** This file currently has a local `waitlistOpen?: boolean` on its `PermitType` type and a `types.filter((pt) => pt.waitlistOpen)` populating the "Waitlists" section. D1 removes `waitlistOpen` from the generated schema, so reconcile it **here**: drop the `waitlistOpen?` field and change the filter to `pt.waitlistMode !== 'none'`. (Without this, D1's `pnpm build` gate fails.)
- [ ] **Step 4** — `pnpm --filter web build` must pass (the contract is now fully reconciled — no `waitlistOpen` reader left in web). Commit: `feat(web): apply availability CTAs (open/waitlist/sold-out) + admin revoke`.

---

## Phase D — cleanup + ship

### Task D1: Drop `waitlist_open` + docs + gate + ship

- [ ] **Step 1 — Migration 0029** `drop_waitlist_open.{up,down}.sql`: up `ALTER TABLE permit_types DROP COLUMN waitlist_open;`; down `ADD COLUMN waitlist_open boolean NOT NULL DEFAULT false;` then `UPDATE permit_types SET waitlist_open=true WHERE waitlist_mode='always';`. Add to `sqlc.yaml`.
- [ ] **Step 2 — remove all remaining `waitlist_open` usages:** the `waitlist_open` selects in queries; the `WaitlistOpen` field in the permits DTO/Create/Update; the OpenAPI `waitlistOpen` property **AND its entry in `PermitType.required`** (leaving it in `required` after dropping the property = invalid spec / codegen still expects it); the `POST /admin/permit-types/{id}/waitlist-open` endpoint + handler + router route + the `SetWaitlistOpen` service method + the `SetPermitTypeWaitlistOpen` **and the now-dead `GetPermitTypeWaitlistOpen`** queries (both orphaned once A2 repointed Submit + the Waitlist action). Grep `grep -rni "waitlist_open\|waitlistopen\|SetWaitlistOpen\|GetPermitTypeWaitlistOpen" backend web` → zero (except migration history). `sqlc generate` + `make gen-go gen-ts`. Add `TestMigration0029DownIsReversible` to `internal/platform/seed_mooring_test.go` — its down re-adds + backfills, so after `Steps(-1)` assert `waitlist_open=true` where `waitlist_mode='always'` (mirrors spec §4 "validate `waitlist_open` re-add before dropping").
- [ ] **Step 3 — CLAUDE.md:** rewrite the waitlist section for the capacity model (the two axes, the 3 policies, the `none` sold-out close, revoke + auto/manual offer, the apply-availability states, the builder section). Update the roadmap if needed.
- [ ] **Step 4 — full gate:**
  ```
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  cd .. && pnpm --filter web build && export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code
  ```
- [ ] **Step 5** — superpowers:finishing-a-development-branch: merge `capacity-waitlists` → master, push (deploy runs 0028+0029), verify live (apex health 200; `/api/v1/admin/permit-types` unauth → 401).

## Definition of done (spec §11)
The HM configures capacity + waitlist policy + fee + auto/manual offer per type via a section that hides the waitlist fields until enabled; applications sell / waitlist / sold-out per policy; revoke frees a slot and (if auto) offers the next; the boater apply list shows open/waitlist/sold-out; the HM sees "X of N sold · Y waiting" — Slices 1–3 + mooring suite green. CLAUDE.md updated.
