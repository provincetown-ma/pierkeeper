# Permit Payments — Slice 3: offline charges + waitlist fee

**Date:** 2026-06-05
**Status:** Design (approved to write spec)
**Program:** "Applying for a permit" — Slice 1 (apply→grant) + Slice 2 (waitlists) are **shipped**.
This is **Slice 3** (the final planned slice of this program): payment tracking, settled
**offline** (the HM records check/cash). Online card payment (Stripe Connect) remains a
separate, later roadmap item.

## 1. Summary

Track what boaters owe and what they've paid, without an online payment processor yet.
Granting a permit raises a **permit fee** charge; joining a waitlist raises an optional
**waitlist-maintenance fee** charge. The harbormaster (HM) **records offline payments**
(check/cash) to mark charges paid. Boaters see their balance (owed/paid). Amounts and GL
codes are **snapshotted** at charge time for stable accounting history (the roadmap's
"line-item snapshot" goal).

Built on Slice 1/2 (`internal/applications`, `permit_applications`, `permits`, `permit_types`
with `price_cents`/`gl_code`/`billing_period`, and the waitlist offer cycle).

**Out of scope (future):** online card payment (Stripe Connect onboarding + Checkout),
recurring/auto-renewal billing, partial payments, refunds, multi-line invoices, and **payment
gating** (a permit stays active regardless of payment in this slice).

## 2. Goals / non-goals

**Goals**
- A `charges` ledger (one row per chargeable event) with snapshotted description/amount/GL.
- **Grant raises a permit-fee charge** (skipped when the price is $0).
- **Joining a waitlist raises a waitlist-fee charge** when the type configures one.
- **Leaving the waitlist voids still-owed waitlist charges** (don't dun someone who left).
- The HM **records an offline payment** (method + reference) → charge `paid`; can **void** a charge.
- The boater sees their charges (owed/paid) and total balance.
- Permit types gain a configurable **waitlist fee**.

**Non-goals (this slice)**
- No Stripe / online payment, no recurring billing, no partial payments/refunds, no
  multi-line invoices, no `PaymentProvider` interface yet (see §6), no payment-gating of permits.

## 3. Locked decisions (with the user)
1. **Flat `charges` model** — one row per chargeable event (permit fee, waitlist fee), with
   snapshotted accounting fields. (Multi-line invoices deferred.)
2. **Permit fee auto-raised on grant**, one billing period, skipped at $0; renewal deferred.
3. **Waitlist fee auto-raised once on join**, when `waitlist_fee_cents > 0`; recurring deferred.

## 4. Data model

### 4.1 `permit_types` (extend)
- `+ waitlist_fee_cents integer NOT NULL DEFAULT 0 CHECK (waitlist_fee_cents >= 0)`.

### 4.2 `charges` (new — RLS forced, tenant-scoped)
```
charges (
  id             uuid pk,
  tenant_id      uuid not null references tenants(id) on delete cascade,
  holder_user_id uuid not null references users(id) on delete cascade,   -- who owes
  kind           text not null check (kind in ('permit_fee','waitlist_fee')),
  permit_id      uuid references permits(id) on delete set null,             -- permit_fee
  application_id uuid references permit_applications(id) on delete set null, -- waitlist_fee
  description    text not null,            -- snapshot, e.g. "Mooring permit"
  amount_cents   integer not null check (amount_cents >= 0),  -- snapshot
  gl_code        text not null,           -- snapshot of permit_type.gl_code at charge time
  status         text not null default 'owed' check (status in ('owed','paid','void')),
  method         text not null default '',  -- 'cash'|'check'|'other' when paid (offline); stripe later
  reference      text not null default '',  -- optional check # / note
  paid_at        timestamptz,
  recorded_by    uuid references users(id) on delete set null,  -- the admin who recorded payment
  created_at     timestamptz not null default now()
)
indexes: (tenant_id), (holder_user_id), (status), (permit_id), (application_id)
RLS: ENABLE + FORCE + tenant_isolation policy (current_setting('app.current_tenant_id', true)::uuid).
```
Snapshot rationale: `description`/`amount_cents`/`gl_code` are copied at creation so a later
edit of the permit type's price/GL doesn't rewrite history.

### 4.3 Migration (0027)
Add `permit_types.waitlist_fee_cents`; create `charges` + indexes + RLS. Down: drop `charges`,
drop the column. No backfill (existing granted permits/waitlisted apps predate paid features;
they simply have no charge rows — acceptable).

## 5. Backend

### 5.1 Queries (`backend/queries/charges.sql`)
- `CreateCharge :one` — insert (tenant_id, holder_user_id, kind, permit_id?, application_id?,
  description, amount_cents, gl_code) → id (status defaults `owed`).
- `ListChargesForTenant :many` — for the HM (RLS-scoped), ordered created_at desc, optional
  status filter via a nullable arg.
- `ListChargesByHolder :many` — the boater's own (`holder_user_id=$1`).
- `RecordChargePayment :exec` — set status='paid', method=$2, reference=$3, paid_at=now(),
  recorded_by=$4 WHERE id=$1 AND status='owed' (idempotent; only an owed charge can be paid).
- `VoidCharge :exec` — set status='void' WHERE id=$1 AND status='owed'.
- `VoidOwedWaitlistChargesForApplication :exec` — set status='void' WHERE application_id=$1
  AND kind='waitlist_fee' AND status='owed' (used when an app leaves the waitlist).

### 5.2 Charge creation in the lifecycle (`internal/applications`, in the existing tx)
- **Grant** (`grantPermit`): after creating the `permits` row, if the permit type's
  `price_cents > 0`, `CreateCharge(kind='permit_fee', permit_id, holder=app.user, description
  "{TypeName} permit", amount=price_cents, gl_code)`. (Extend `GetPermitTypeGrantInfo` to also
  return `price_cents, gl_code, name`.)
- **Waitlist join**: when an application **first** becomes `waitlisted` (the auto-join path in
  `Submit` AND the HM `Waitlist` action), if `waitlist_fee_cents > 0`, `CreateCharge(
  kind='waitlist_fee', application_id, holder=app.user, description "{TypeName} waitlist fee",
  amount=waitlist_fee_cents, gl_code)`. **Use one shared query** `GetPermitTypeWaitlistFee :one`
  (`SELECT waitlist_fee_cents, gl_code, name FROM permit_types WHERE id=$1`) on **both** entry
  paths — the `Submit` auto-join path (which resolves the type via `GetActivePermitType` /
  `GetMooringPermitTypeID`) and the HM `Waitlist` action (which today does **no** price/fee
  lookup — it must add this call). Only first-entry charges: re-entry via decline-stay
  (`offered → waitlisted`, via `SetApplicationStatus`, never `SetWaitlisted`) does NOT charge.
- **Leaving the waitlist**: when an application transitions to `withdrawn` or `rejected`, call
  `VoidOwedWaitlistChargesForApplication(appID)` in the same tx. (Decline-stay does NOT void;
  mooring accept → `approved` does NOT void.) **Deliberate decision:** `waitlisted →
  under_review` (HM pulls an app off the waitlist back into normal review) does **not** void
  the owed waitlist charge — the applicant is still in process and the fee stands.

### 5.3 Charges service (`internal/billing/service.go` — NEW package; the name freed up when the catalog moved to `internal/permits`)
`internal/billing` owns the standalone charge operations (separate from the lifecycle): a
`Charge` DTO + `List(tid, statusFilter)`, `ListMine(tid, holder)`, `RecordPayment(tid, id,
method, reference, adminID)`, `Void(tid, id)`. All via `store.WithTenantTx` (RLS). The
lifecycle (`internal/applications`) calls the gen `CreateCharge`/`VoidOwed...` queries
DIRECTLY inside its own grant/waitlist transactions (no service dependency → no import cycle).

### 5.4 Endpoints (OpenAPI-first, RequireAdmin / RequireAuth)
- HM: `GET /admin/charges` (optional `?status=owed|paid|void`), `POST /admin/charges/{id}/record-payment`
  `{method, reference?}` → 204, `POST /admin/charges/{id}/void` → 204.
- Boater: `GET /charges/mine` (auth) → the holder's charges + a computed `balanceCents` (sum of `owed`).
- Builder: add `waitlistFeeCents` to the `PermitType` schema + `PermitTypeInput` (create/update)
  + the catalog service.
- `Charge` schema: `{ id, kind, description, amountCents, glCode, status, method, reference,
  paidAt, permitId?, applicationId?, createdAt }`.

### 5.5 Money discipline (convention #6)
Server is the source of truth for amounts; integer cents end-to-end; GL code snapshotted.
`record-payment` validates the method (`cash|check|other`) and only transitions an `owed`
charge. The actor recorded is the resolved admin (`recorded_by`).

## 6. Deliberate YAGNI — no `PaymentProvider` interface yet
Offline settlement is "mark paid"; there is no second implementation to abstract. The charges
service stays concrete now; the `PaymentProvider` interface (Checkout/PaymentIntent) is
introduced **with the Stripe online slice**, where the charge already carries the fields a
provider needs (status/method, and a future `external_payment_id`). This keeps the slice
honest to YAGNI while leaving a clean seam (the `charges` row is the unit a provider settles).

## 7. Web

- **Boater `/applications`:** a **Balance** section listing the holder's charges (description ·
  amount · status badge owed/paid/void) and a total **balance due** (sum of owed). No pay
  button yet (online is later) — copy notes "pay your harbormaster directly; they'll mark it paid."
- **HM admin — Charges/Payments view:** a list (`GET /admin/charges`) with status filter; each
  `owed` charge has a **Record payment** action (method dropdown cash/check/other + optional
  reference) → `record-payment`; a **Void** action. Reachable from the admin overlay
  ("Payments") and/or the review queue page.
- **Builder (`AdminPermitTypes`)**: a **Waitlist fee** field (dollars↔cents) next to price.

## 8. Testing
- Grant a priced type → a `permit_fee` charge (owed, snapshot amount/GL); grant a $0 type → no charge.
- A type with a waitlist fee: joining the waitlist (auto + HM action) → a `waitlist_fee` charge;
  $0 fee → none.
- `record-payment` → paid (method/reference/paid_at/recorded_by set); re-recording a paid
  charge is a no-op (only `owed` transitions). `void` → void.
- Leaving the waitlist (withdraw/reject) voids the owed waitlist charge; a PAID one stays.
- `GET /charges/mine` holder-scoped (not others); `GET /admin/charges` admin-guarded (403 non-admin).
- Snapshot survives a later permit-type price/GL change (charge amount/gl unchanged).
- Slice 1/2 flows + the mooring suite stay green.

## 9. Files (indicative)
- `backend/migrations/0027_charges.{up,down}.sql`, `sqlc.yaml`.
- `backend/queries/charges.sql` (new); `backend/queries/applications.sql`/`permit_types.sql`
  (type lookups return price/gl/name/waitlist_fee).
- `backend/internal/billing/service.go` (new); `internal/applications/{permits,waitlist,service}.go`
  (raise/void charges in-tx); `internal/permits/service.go` (waitlist_fee_cents).
- `openapi/openapi.yaml` + regen; `internal/api/*` handlers + router; `cmd/server/main.go` (wire billing).
- `web/src/pages/{MyApplications,AdminApplications,AdminPermitTypes}.tsx` (+ maybe a small Charges admin view).
- `CLAUDE.md` (new "Billing / charges" section; roadmap update). **Reconcile** the existing
  "Permit types — built" / roadmap wording that describes GL snapshotting onto *invoice line
  items* and a `PaymentProvider` interface "next" — Slice 3 snapshots onto **flat `charges`**
  (no invoice header) and **defers** `PaymentProvider` to the Stripe slice; update so the doc
  doesn't contradict itself (convention #12).

## 10. Definition of done
Granting a priced permit and joining a waitlist (with a fee) create owed charges with
snapshotted amount/GL; the HM records an offline payment to mark them paid (and can void);
leaving the waitlist voids owed waitlist fees; the boater sees their balance; permit types
carry a configurable waitlist fee — all while Slice 1/2 flows + the mooring suite stay green.
CLAUDE.md updated in the same change.
