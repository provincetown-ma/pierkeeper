# Permit Payments — Slice 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Offline-first payment tracking: granting a permit raises a permit-fee charge; joining a waitlist raises an optional waitlist-fee charge; the HM records check/cash payments (and voids); boaters see their balance.

**Architecture:** A flat `charges` ledger (snapshot description/amount/GL). The lifecycle (`internal/applications`) raises/voids charges by calling gen queries directly inside its existing grant/waitlist transactions. A new `internal/billing` service owns the standalone charge ops (list/record-payment/void/mine). No Stripe, no recurring, no PaymentProvider interface yet.

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate, PostGIS), OpenAPI-first (oapi-codegen v2.7.0 + openapi-typescript), React+Vite+TS.

**Spec:** `docs/superpowers/specs/2026-06-05-payments-slice3-design.md`

---

## Conventions (every task)
- **Backend tests:** `cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s` (pg17+PostGIS on :5433).
- **Codegen:** `export PATH="$PATH:$(go env GOPATH)/bin" && make generate` (v2.7.0; never hand-edit `internal/api/gen.go` / `packages/core/src/generated/schema.ts`; re-running codegen must leave `git diff` clean). sqlc: edit `queries/*.sql`, `sqlc generate`.
- **Frontend:** `pnpm --filter web build`. Tenant-scoped DB via `store.WithTenantTx`. Money = integer cents; server is source of truth (convention #6).
- Commit after each task; trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Branch `payments-slice3` off master. Slice 1/2 + mooring suite staying green is the gate.

## File map
| File | Responsibility |
|---|---|
| `backend/migrations/0027_charges.{up,down}.sql`, `sqlc.yaml` | charges table + `waitlist_fee_cents` |
| `backend/queries/charges.sql` (new) | CreateCharge, list/byHolder, RecordChargePayment, VoidCharge, VoidOwedWaitlist…, GetPermitTypeWaitlistFee |
| `backend/queries/applications.sql` | extend `GetPermitTypeGrantInfo` (price_cents, gl_code, name) |
| `backend/internal/applications/{permits,waitlist,service}.go` | raise/void charges in-tx |
| `backend/internal/billing/service.go` (new) | Charge DTO + List/ListMine/RecordPayment/Void |
| `backend/internal/permits/service.go` | `waitlist_fee_cents` on the catalog DTO + create/update |
| `openapi/openapi.yaml`, `internal/api/*`, `router.go`, `cmd/server/main.go` | endpoints + wiring |
| `web/src/pages/{MyApplications,AdminApplications,AdminPermitTypes}.tsx` | boater balance, HM charges, builder fee field |
| `CLAUDE.md` | Billing/charges section + roadmap reconcile |

---

## Phase A — schema + charge queries

### Task A1: Migration 0027 + charge queries

**Files:** create `backend/migrations/0027_charges.{up,down}.sql`; modify `backend/sqlc.yaml`; create `backend/queries/charges.sql`; modify `backend/queries/applications.sql`.

- [ ] **Step 1 — up migration:**
```sql
-- Slice 3: offline payment charges + per-type waitlist fee.
ALTER TABLE permit_types ADD COLUMN waitlist_fee_cents integer NOT NULL DEFAULT 0
  CHECK (waitlist_fee_cents >= 0);

CREATE TABLE charges (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    holder_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind           text NOT NULL CHECK (kind IN ('permit_fee','waitlist_fee')),
    permit_id      uuid REFERENCES permits(id) ON DELETE SET NULL,
    application_id uuid REFERENCES permit_applications(id) ON DELETE SET NULL,
    description    text NOT NULL,
    amount_cents   integer NOT NULL CHECK (amount_cents >= 0),
    gl_code        text NOT NULL,
    status         text NOT NULL DEFAULT 'owed' CHECK (status IN ('owed','paid','void')),
    method         text NOT NULL DEFAULT '',
    reference      text NOT NULL DEFAULT '',
    paid_at        timestamptz,
    recorded_by    uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_charges_tenant ON charges (tenant_id);
CREATE INDEX idx_charges_holder ON charges (holder_user_id);
CREATE INDEX idx_charges_status ON charges (status);
CREATE INDEX idx_charges_permit ON charges (permit_id);
CREATE INDEX idx_charges_app    ON charges (application_id);
ALTER TABLE charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE charges FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON charges
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```
- [ ] **Step 2 — down migration:** `DROP TABLE IF EXISTS charges;` then `ALTER TABLE permit_types DROP COLUMN waitlist_fee_cents;`.
- [ ] **Step 3** — add `- "migrations/0027_charges.up.sql"` to `backend/sqlc.yaml` after 0026.
- [ ] **Step 4 — `backend/queries/charges.sql`:**
  - `CreateCharge :one` — INSERT (tenant_id, holder_user_id, kind, permit_id [narg], application_id [narg], description, amount_cents, gl_code) RETURNING id.
  - `ListChargesForTenant :many` — `SELECT * ... WHERE (sqlc.narg(status)::text IS NULL OR status = sqlc.narg(status)) ORDER BY created_at DESC` (RLS scopes to tenant).
  - `ListChargesByHolder :many` — `WHERE holder_user_id = $1 ORDER BY created_at DESC`.
  - `RecordChargePayment :exec` — `UPDATE charges SET status='paid', method=$2, reference=$3, paid_at=now(), recorded_by=sqlc.narg(recorded_by) WHERE id=$1 AND status='owed'`.
  - `VoidCharge :exec` — `UPDATE charges SET status='void' WHERE id=$1 AND status='owed'`.
  - `VoidOwedWaitlistChargesForApplication :exec` — `UPDATE charges SET status='void' WHERE application_id=$1 AND kind='waitlist_fee' AND status='owed'`.
  - `GetPermitTypeWaitlistFee :one` — `SELECT waitlist_fee_cents, gl_code, name FROM permit_types WHERE id=$1`.
- [ ] **Step 5 — extend `GetPermitTypeGrantInfo`** in `queries/applications.sql` to also `SELECT price_cents, gl_code, name` (it currently returns spatial_mode, billing_period). `export PATH="$PATH:$(go env GOPATH)/bin" && cd backend && sqlc generate && go build ./...` — fix the call site in `permits.go`/`service.go` (the extra returned fields are just unused for now until B1).
- [ ] **Step 6** — full suite green (new table/column don't break anything). **Add a `TestMigration0027DownIsReversible`** (sibling to the 0026 one in `internal/platform/seed_mooring_test.go`: up → seed a tenant+user+permit_type+permit, INSERT a `charges` row via superuser pool, Steps(-1), assert no error, Steps(1)). Commit: `feat(billing): migration 0027 charges + waitlist_fee_cents + queries`.

---

## Phase B — backend

### Task B1: Raise/void charges in the lifecycle

**Files:** `internal/applications/permits.go` (grant→permit_fee), `service.go` (Submit auto-join + the transition void), `waitlist.go` (HM Waitlist action→waitlist_fee).

- [ ] **Step 1 — permit-fee on grant.** ⚠️ `GetPermitTypeGrantInfo` is called in **`transition`** (service.go ~line 572, `gi, e := q.GetPermitTypeGrantInfo(...)`), NOT inside `grantPermit` — `grantPermit` only receives `gi.BillingPeriod`. So create the charge **in `transition`, immediately after the `grantPermit(...)` call returns the new permit id**, where both the permit id and `gi` (now also carrying `PriceCents/GlCode/Name`) are in scope: if `gi.PriceCents > 0`, `q.CreateCharge(kind='permit_fee', permit_id=<id returned by grantPermit>, holder=app.UserID, description=gi.Name+" permit", amount=gi.PriceCents, gl_code=gi.GlCode)`. Skip entirely when price is 0. (If `grantPermit` doesn't currently return the permit id, have it return it — it inserts the `permits` row.)
- [ ] **Step 2 — waitlist-fee on join.** Add a helper `raiseWaitlistFee(ctx, q, tid, appID, holderID)` that calls `GetPermitTypeWaitlistFee(permitTypeID)` and, if `waitlist_fee_cents > 0`, `CreateCharge(kind='waitlist_fee', application_id=appID, holder=holderID, description=name+" waitlist fee", amount=waitlist_fee_cents, gl_code)`. Call it on BOTH first-entry paths:
  - `Submit` auto-join (when it inserts `status='waitlisted'`) — needs the resolved permit_type_id + the applicant user id (both available there).
  - the HM `Waitlist` action in `waitlist.go` (after the `submitted/under_review → waitlisted` flip) — it has the app (with permit_type_id + user_id via `GetApplicationForAdmin`).
  Do NOT charge on decline-stay (`offered→waitlisted` via `SetApplicationStatus`).
- [ ] **Step 3 — void on leave.** There are **THREE distinct insertion points** that reach `withdrawn`/`rejected` (no single chokepoint — `DeclineOffer` flips status inline, not via `transition`). Add `q.VoidOwedWaitlistChargesForApplication(appID)` in the SAME tx at each:
  1. `transition`'s **reject** branch (to `StatusRejected`), and the applicant **withdraw** via `transition` if applicable;
  2. `Withdraw(...)` (service.go ~line 332) — its own tx;
  3. `DeclineOffer(..., stay=false)` (waitlist.go ~line 160) — flips `offered → withdrawn` inline via `SetApplicationStatus`.
  (No-op when there are no owed waitlist charges.) Do NOT void on: decline-**stay** (`offered→waitlisted`), mooring **accept** (`offered→approved`), `waitlisted→under_review`, or the counter-proposal `Decline` (`proposed→under_review`, a DIFFERENT method from `DeclineOffer` — don't confuse them).
- [ ] **Step 4 (TDD) — e2e** `internal/api/charges_e2e_test.go` (new). The `/charges/mine` endpoint and the builder `waitlistFeeCents` field do NOT exist yet (B2/B3) — so **assert entirely via the superuser pool** (`SELECT ... FROM charges`) and set prices/fees via superuser `UPDATE permit_types SET price_cents=... / waitlist_fee_cents=...`: grant a priced application → a `permit_fee` charge (owed, correct amount/gl, holder); grant a $0 type → no charge; open a type's waitlist + set its `waitlist_fee_cents` → a new auto-waitlisted application → a `waitlist_fee` charge; then withdraw it → the owed waitlist charge is `void`; decline-stay does NOT create a second charge. (B2/B3 add endpoint-based assertions.)
- [ ] **Step 5** — full suite green; commit: `feat(billing): raise permit-fee on grant + waitlist-fee on join; void owed waitlist fees on leave`.

### Task B2: Charges service + endpoints

**Files:** `internal/billing/service.go` (new), `openapi/openapi.yaml`, `internal/api/*` handlers, `router.go`, `cmd/server/main.go`.

- [ ] **Step 1 — `internal/billing/service.go`** (NEW package; the name is free since the catalog is `internal/permits`): `type Service struct{ store *db.Store }`, `NewService(store)`. `Charge` DTO (id, kind, description, amountCents, glCode, status, method, reference, paidAt, permitId?, applicationId?, createdAt). Methods (all `WithTenantTx`): `List(ctx, tid, status *string)`, `ListMine(ctx, tid, holder)`, `RecordPayment(ctx, tid, id, method, reference string, adminID uuid.UUID) error` (validate method ∈ {cash,check,other} → else a 400 sentinel), `Void(ctx, tid, id)`.
- [ ] **Step 2 — OpenAPI:** schema `Charge`; `GET /admin/charges` (RequireAdmin, optional `?status=`), `POST /admin/charges/{id}/record-payment` `{method, reference?}`→204, `POST /admin/charges/{id}/void`→204; `GET /charges/mine` (RequireTenant+RequireAuth) → `{ charges: [Charge], balanceCents }`. Regenerate Go+TS.
- [ ] **Step 3 — handlers + router + main.go.** New `billing_handlers.go`; wire routes under the right guards (admin under `RequireAdmin`; `/charges/mine` under `RequireTenant`+`RequireAuth`); add a `billing *billing.Service` field + param to `api.Server`/`NewServer` (server.go), construct `billing.NewService(store)` in `cmd/server/main.go:73`, and pass it. **Update ALL `NewServer` call sites** (the build breaks otherwise): `cmd/server/main.go:73`, `internal/api/auth_e2e_test.go:~117`, `internal/api/map_e2e_test.go:~88`, `internal/api/server_test.go:~59` — each adds `billing.NewService(store)` as the new arg (mirror how the prior `permits.NewService(store)` arg was threaded).
- [ ] **Step 4 (TDD) — e2e** (extend `charges_e2e_test.go`): `GET /charges/mine` returns the holder's charges + correct `balanceCents` (sum of owed); a different user sees none. `GET /admin/charges` admin-only (non-admin 403), `?status=owed` filters. `POST /admin/charges/{id}/record-payment {method:"check", reference:"#123"}` → 204 and the charge is `paid` (method/reference/paid_at/recorded_by set); re-recording → still paid (no-op, only owed transitions). `void` an owed charge → void. Bad method → 400.
- [ ] **Step 5** — full suite green; commit: `feat(billing): charges service + endpoints (record offline payment, void, mine, admin list)`.

### Task B3: Waitlist fee on the permit-type builder

**Files:** `internal/permits/service.go`, `openapi/openapi.yaml`, `internal/api/permit_handlers.go`, `queries/permit_types.sql`.

- [ ] **Step 1** — add `WaitlistFeeCents int` to the permits `PermitType` DTO + `CreateInput`/`UpdateInput`; include `waitlist_fee_cents` in `ListPermitTypes` SELECT, `CreatePermitType` INSERT, and `UpdatePermitType` (COALESCE narg). `sqlc generate`.
- [ ] **Step 2 — OpenAPI:** add `waitlistFeeCents` (integer) to `PermitType` + `PermitTypeInput`. Regenerate. Map it in `permitTypeToAPI` + the create/update handlers.
- [ ] **Step 3 (TDD) — e2e:** create a permit type with `waitlistFeeCents: 5000` → readback shows it; update it → changes; it drives the B1 waitlist-fee charge (a new waitlisted app for that type now raises a $50 charge — assert). Full suite green. Commit: `feat(billing): configurable waitlist fee on permit types`.

---

## Phase C — web

### Task C1: Boater balance (`MyApplications.tsx`)

- [ ] **Step 1** — fetch `GET /charges/mine`; add a **Balance** section: list each charge (description · amount [dollars] · status badge owed/paid/void) and a **Balance due** total (from `balanceCents`). Copy for owed: "Pay your harbormaster directly; they'll mark it paid." Empty → "No charges."
- [ ] **Step 2** — `pnpm --filter web build`; commit: `feat(web): boater balance + charges list`.

### Task C2: HM charges view + builder fee field

**Files:** `web/src/pages/AdminApplications.tsx` (or a small dedicated charges section/page), `web/src/pages/AdminPermitTypes.tsx`, nav in `Harbor.tsx`.

- [ ] **Step 1 — HM charges.** Add a **Payments** section/view fetching `GET /admin/charges` (with a status filter): list charges (holder, description, amount, status, paid info). Each `owed` charge → a **Record payment** control (method dropdown cash/check/other + optional reference) → `POST /admin/charges/{id}/record-payment`; a **Void** action. Refresh after actions. Link it from the admin overlay ("Payments") in `Harbor.tsx` and/or as a section on the queue page.
- [ ] **Step 2 — builder fee field.** In `AdminPermitTypes.tsx`, add a **Waitlist fee** input (dollars↔cents) next to Price, wired into the draft + create/update body (`waitlistFeeCents`).
- [ ] **Step 3** — `pnpm --filter web build`; commit: `feat(web): HM payments view (record/void) + waitlist-fee builder field`.

---

## Phase D — docs + ship

### Task D1: CLAUDE.md + full gate + ship
- [ ] **Step 1** — add a **"Billing / charges (built)"** section to `CLAUDE.md` (charges table, permit-fee-on-grant, waitlist-fee-on-join, void-on-leave, offline record-payment/void, `/charges/mine` + `/admin/charges`, the waitlist-fee builder field, offline-only). **Reconcile** the existing permit-types/roadmap wording (GL snapshots onto flat `charges`, not invoice line items; `PaymentProvider` deferred to the Stripe slice). Mark the roadmap's "Invoices + line items + payment status" item as partially delivered (offline charges); Stripe Connect onboarding + online Checkout remain. **Also fix the now-stale "Billing — product/service catalog (built)" section**, which still describes a `products` table + a `billing_e2e_test.go` gate that no longer exist (the catalog became `internal/permits`/`permit_types`); `internal/billing` is now the charges package — make the doc match reality (convention #12).
- [ ] **Step 2 — full gate:**
  ```
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  cd .. && pnpm --filter web build && export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code
  ```
- [ ] **Step 3** — superpowers:finishing-a-development-branch: merge `payments-slice3` → master, push (deploy runs migration 0027), verify live (apex health 200; `/api/v1/admin/charges` unauth → 401; `/api/v1/charges/mine` at apex → 404 tenant-required).

## Definition of done (spec §10)
Granting a priced permit + joining a waitlist (with a fee) create owed charges with snapshotted amount/GL; the HM records offline payment to mark them paid (and can void); leaving the waitlist voids owed waitlist fees; the boater sees their balance; permit types carry a configurable waitlist fee — all while Slice 1/2 + the mooring suite stay green. CLAUDE.md updated.
