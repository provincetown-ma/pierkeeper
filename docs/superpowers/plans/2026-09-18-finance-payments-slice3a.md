# Finance Slice 3a — Online invoice payment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A boater can pay an outstanding invoice online by card — Stripe Checkout on the *municipality's own connected account* — with the optional convenience fee as a line item, webhook-driven settlement, and HM refunds.

**Architecture:** `PaymentProvider` grows the three Checkout/Refund methods the interface doc already anticipates (the aggregate `*client.API` means no new stripe-go imports). `internal/finance` owns session creation/teardown/refund orchestration; `internal/billing` stays the ledger and gains the paid-charge/pending-payment queries. The existing apex webhook (`/api/v1/webhooks/stripe`) grows three event cases, resolving the tenant from `event.Account` via `GetTenantForStripeAccount` (its first consumer). **No migration** — 0063 already shipped the `payments` Stripe columns, the `convenience_fee` kind, and the `refunded` statuses.

**Tech Stack:** Go (chi, pgx, sqlc, oapi-codegen), stripe-go v82, PostgreSQL RLS, React+Vite+TS, Vitest+RTL+MSW.

**Spec:** `docs/superpowers/specs/2026-09-17-finance-stripe-design.md` — "Direct charges" (decision 2), hosted Checkout (3), convenience fee (6), refunds (9). **Slice 3b (deferred to its own plan):** the cart, instant-purchase permit types, `pending_payment` applications + the capacity guard, auto-grant on payment, multi-item checkout, the checkout sign-in gate. Nothing here may depend on those.

**Conventions:** OpenAPI-first (`make generate`); sqlc only; tests in the same change; CLAUDE.md **and `docs/prod-launch-checklist.md`** updated in the same change. Gate = `cd backend && go test ./... -timeout 1500s` + `pnpm --filter web test` + `pnpm --filter web build`. Known pre-existing failure to ignore: `internal/ingest TestOverviewRenderE2E` (local GDAL).

---

## Semantics locked by this plan

- **Direct charges.** Every Checkout Session is created **on the tenant's connected account** (`params.SetStripeAccount(acctID)`), so the town is merchant of record and funds settle to its bank. No application fee.
- **Who may pay:** the invoice's **holder only** (admin-initiated payment is out of scope — the HM records offline payments instead). Unknown invoice / not yours → **404** (the no-leak rule). Payable only when `status='open'` and `balanceCents > 0`, and only when the town's `charges_enabled` is true (else **409 `ErrPaymentsUnavailable`**).
- **Convenience fee:** when `finance_settings.convenience_fee_mode='pass_through'`, session creation raises ONE `convenience_fee` charge (`owed`, attached to the same invoice, GL = the configured fee code, description `"Card processing fee"`) so **the invoice always tells the truth about what's being charged**; it is a Checkout line item like every other line. Fee math is the pure, unit-tested `ConvenienceFeeCents(subtotal, percentBp, fixedCents) = round(subtotal*bp/10000) + fixed`. Absorb mode adds nothing.
- **One pending payment per session:** session creation inserts a `payments` row (`status='pending'`, `method='card'`, `stripe_checkout_session_id` — the partial-unique index is the webhook idempotency key, amount = owed total *including* the fee).
- **Settlement (`checkout.session.completed`)**: payment → `succeeded` (+`succeeded_at`, `stripe_payment_intent_id`), every owed line of the invoice → `paid` (method `card`, reference = the payment-intent id, `payment_id`), invoice status synced → `paid`. **Idempotent**: re-delivery finds the payment already `succeeded` and no-ops.
- **Abandonment (`checkout.session.expired`, or the boater returning to the cancel URL):** payment → `failed`; **only the convenience-fee charge is voided** (the original lines stay owed — the invoice is still due); invoice status synced. The cancel-return endpoint proactively calls `ExpireCheckoutSession` (Stripe emits no webhook on cancel) and is idempotent with the webhook.
- **Refunds are whole-payment, full-amount** (partial is future work): `CreateRefund` on the connected account → payment `refunded` (+`refunded_at`/`refunded_by`), its charges → `refunded` (+`refunded_at`), every invoice those charges belong to → `refunded`. `charge.refunded` is the idempotent confirmation **and** catches dashboard-initiated refunds. Refunding never revokes a permit (explicit, per spec). Offline payments (cash/check/other) get a record-keeping-only "mark refunded" — same ledger effect, no Stripe call.
- **Status polling:** `GET /checkout/status?session=…` is **holder-scoped** (every payer is signed in) and returns `{status, amountCents, invoiceId}` only.

## File structure

**New**
- `backend/queries/payments.sql` — pending/card payment + refund + paid-charge queries
- `backend/internal/finance/checkout.go` — session create / status / cancel / settle / expire
- `backend/internal/finance/refunds.go` — refund orchestration (card + offline)
- `backend/internal/finance/fee.go` + `fee_test.go` — the pure fee math
- `backend/internal/api/checkout_handlers.go`
- `backend/internal/api/checkout_e2e_test.go`
- `web/src/pages/CheckoutReturn.tsx` (+ test) — success/cancel landing

**Modified**
- `backend/internal/finance/{provider.go,stripe.go,fake.go}` — 3 new methods
- `backend/internal/api/stripe_webhook_handler.go` — 3 new event cases
- `backend/internal/billing/invoices.go` — `MarkInvoiceChargesRefunded` wiring / refund helpers
- `backend/queries/{charges.sql,invoices.sql}` — paid-at-creation charge, refund updates
- `openapi/openapi.yaml`, `backend/internal/api/router.go`
- `web/src/pages/InvoiceShow.tsx` (+ test) — Pay online
- `web/src/pages/AdminInvoices.tsx` (+ test) — Refund action
- `web/src/App.tsx`, `backend/internal/webui/embed.go`
- `CLAUDE.md`, `docs/prod-launch-checklist.md`

---

### Task 0: Branch

- [ ] `git checkout -b feat/finance-payments` from clean local `master`.

---

### Task 1: The pure fee math (TDD)

**Files:** create `backend/internal/finance/fee.go`, `backend/internal/finance/fee_test.go`.

- [ ] **Step 1.1: failing test** (`fee_test.go`, package `finance`):

```go
package finance

import "testing"

func TestConvenienceFeeCents(t *testing.T) {
	cases := []struct {
		name                       string
		subtotal, percentBp, fixed int
		want                       int
	}{
		{"stripe default on $100", 10000, 290, 30, 320},   // 290 + 30
		{"rounds to the nearest cent", 999, 290, 30, 59},  // 28.971 → 29, +30
		{"zero subtotal still charges nothing", 0, 290, 30, 0},
		{"percent only", 5000, 300, 0, 150},
		{"fixed only", 5000, 0, 50, 50},
		{"no fee configured", 5000, 0, 0, 0},
	}
	for _, c := range cases {
		if got := ConvenienceFeeCents(c.subtotal, c.percentBp, c.fixed); got != c.want {
			t.Fatalf("%s: ConvenienceFeeCents(%d,%d,%d) = %d, want %d", c.name, c.subtotal, c.percentBp, c.fixed, got, c.want)
		}
	}
}
```

Run: `cd backend && go test ./internal/finance/ -run TestConvenienceFeeCents` → FAIL (undefined).

- [ ] **Step 1.2: implement** `fee.go`:

```go
package finance

// ConvenienceFeeCents computes the pass-through card-processing fee added at online
// checkout: percent (in basis points) of the subtotal, rounded to the nearest cent,
// plus the fixed part. A zero subtotal is never charged a fee (nothing is being paid).
// Absorb-mode tenants never call this.
func ConvenienceFeeCents(subtotalCents, percentBp, fixedCents int) int {
	if subtotalCents <= 0 {
		return 0
	}
	pct := (subtotalCents*percentBp + 5000) / 10000 // round-half-up at the cent
	return pct + fixedCents
}
```

- [ ] **Step 1.3:** run → PASS. **Commit:** `feat(finance): pure convenience-fee math`.

---

### Task 2: PaymentProvider — Checkout + Refund (fake first)

**Files:** modify `backend/internal/finance/{provider.go,stripe.go,fake.go}`.

- [ ] **Step 2.1: extend the interface** (`provider.go`) — add the value types and methods:

```go
// CheckoutLine is one line item shown on the Stripe-hosted payment page.
type CheckoutLine struct {
	Description string
	AmountCents int
}

// CheckoutRequest describes a hosted payment session on a connected account.
type CheckoutRequest struct {
	AccountID  string // the municipality's connected account (direct charge)
	Lines      []CheckoutLine
	SuccessURL string
	CancelURL  string
	Email      string            // prefills the payer's email
	Metadata   map[string]string // our payment id, invoice id
}

// CheckoutSession is the created session: its id + the URL to send the payer to.
type CheckoutSession struct {
	ID  string
	URL string
}
```

and on the interface (keeping the existing three):

```go
	// CreateCheckoutSession opens a hosted payment page ON the connected account.
	CreateCheckoutSession(ctx context.Context, req CheckoutRequest) (CheckoutSession, error)
	// ExpireCheckoutSession abandons an open session (the cancel-return teardown —
	// Stripe emits no webhook when the payer backs out).
	ExpireCheckoutSession(ctx context.Context, accountID, sessionID string) error
	// CreateRefund fully refunds a payment intent on the connected account.
	CreateRefund(ctx context.Context, accountID, paymentIntentID string) error
```

- [ ] **Step 2.2: FakeProvider** (`fake.go`) — deterministic, inspectable (every automated test uses it):

```go
// FakeSession records a session the fake created, so tests can assert line items and
// drive the lifecycle (complete / expire) without Stripe.
type FakeSession struct {
	ID, AccountID, SuccessURL, CancelURL string
	Lines                                []CheckoutLine
	Metadata                             map[string]string
	Expired                              bool
}

// on FakeProvider: Sessions map[string]*FakeSession; Refunds []string (payment intents)
```

`CreateCheckoutSession` mints `cs_fake%03d` + URL `https://checkout.stripe.example/pay/{id}`, stores the session, returns it. `ExpireCheckoutSession` marks `Expired` (unknown id → error). `CreateRefund` appends the intent id (unknown account → error is fine; keep it permissive). Guard everything with the existing mutex.

- [ ] **Step 2.3: StripeProvider** (`stripe.go`) — real implementation. Verify against the fetched v82 module (`go doc github.com/stripe/stripe-go/v82 CheckoutSessionParams`) and adapt names if they differ:

```go
func (p *StripeProvider) CreateCheckoutSession(ctx context.Context, req CheckoutRequest) (CheckoutSession, error) {
	items := make([]*stripe.CheckoutSessionLineItemParams, 0, len(req.Lines))
	for _, l := range req.Lines {
		items = append(items, &stripe.CheckoutSessionLineItemParams{
			Quantity: stripe.Int64(1),
			PriceData: &stripe.CheckoutSessionLineItemPriceDataParams{
				Currency:   stripe.String(string(stripe.CurrencyUSD)),
				UnitAmount: stripe.Int64(int64(l.AmountCents)),
				ProductData: &stripe.CheckoutSessionLineItemPriceDataProductDataParams{
					Name: stripe.String(l.Description),
				},
			},
		})
	}
	params := &stripe.CheckoutSessionParams{
		Mode:       stripe.String(string(stripe.CheckoutSessionModePayment)),
		LineItems:  items,
		SuccessURL: stripe.String(req.SuccessURL),
		CancelURL:  stripe.String(req.CancelURL),
	}
	if req.Email != "" {
		params.CustomerEmail = stripe.String(req.Email)
	}
	for k, v := range req.Metadata {
		params.AddMetadata(k, v)
	}
	params.Context = ctx
	params.SetStripeAccount(req.AccountID) // DIRECT charge on the municipality's account
	sess, err := p.api.V1CheckoutSessions.Create(ctx, params)
	if err != nil {
		return CheckoutSession{}, err
	}
	return CheckoutSession{ID: sess.ID, URL: sess.URL}, nil
}
```

plus `ExpireCheckoutSession` (`V1CheckoutSessions.Expire`) and `CreateRefund` (`V1Refunds.Create` with `PaymentIntent`), both `SetStripeAccount(accountID)`. **If the v82 accessor names differ** (e.g. `p.api.CheckoutSessions.New`), follow what `go doc` reports — the plan's contract is the behavior, not the method spelling.

- [ ] **Step 2.4:** `go build ./...` clean; `go test ./internal/finance/` passes. **Commit:** `feat(finance): PaymentProvider gains Checkout + Refund (fake + stripe impls)`.

---

### Task 3: Queries — pending card payments, paid charges, refunds

**Files:** create `backend/queries/payments.sql`; modify `backend/queries/{charges.sql,invoices.sql}` as needed; `make sqlc`.

- [ ] **Step 3.1:** `backend/queries/payments.sql`:

```sql
-- Card payments (tenant-scoped, RLS — run via WithTenantTx) for the online checkout.

-- name: CreatePendingCardPayment :one
-- One row per Checkout Session. stripe_checkout_session_id is partial-UNIQUE, so a
-- duplicated create is caught by the constraint (the webhook idempotency key).
INSERT INTO payments (tenant_id, holder_user_id, amount_cents, method, status, stripe_checkout_session_id)
VALUES ($1, $2, $3, 'card', 'pending', $4)
RETURNING id;

-- name: GetPaymentBySession :one
SELECT id, tenant_id, holder_user_id, amount_cents, status, stripe_payment_intent_id
FROM payments WHERE stripe_checkout_session_id = $1;

-- name: GetPaymentForRefund :one
SELECT id, holder_user_id, amount_cents, method, status, stripe_payment_intent_id
FROM payments WHERE id = $1;

-- name: MarkPaymentSucceeded :execrows
-- Guarded to 'pending' so a re-delivered webhook is a no-op (0 rows).
UPDATE payments SET status='succeeded', succeeded_at=now(), stripe_payment_intent_id=$2
WHERE id=$1 AND status='pending';

-- name: MarkPaymentFailed :execrows
UPDATE payments SET status='failed' WHERE id=$1 AND status='pending';

-- name: MarkPaymentRefunded :execrows
-- Guarded to 'succeeded' so a re-delivered charge.refunded is a no-op.
UPDATE payments SET status='refunded', refunded_at=now(), refunded_by=sqlc.narg(refunded_by)
WHERE id=$1 AND status='succeeded';

-- name: MarkPaymentChargesPaid :exec
-- Settle every owed line of the invoice this payment covers.
UPDATE charges SET status='paid', method='card', reference=$3, paid_at=now(), payment_id=$1
WHERE invoice_id=$2 AND status='owed';

-- name: MarkPaymentChargesRefunded :many
-- Flip a payment's paid charges to refunded; returns their invoice ids for status sync.
UPDATE charges SET status='refunded', refunded_at=now()
WHERE payment_id=$1 AND status='paid'
RETURNING invoice_id;

-- name: VoidConvenienceFeeForInvoice :exec
-- Abandoned checkout: only the fee line is cancelled; the real lines stay owed.
UPDATE charges SET status='void'
WHERE invoice_id=$1 AND kind='convenience_fee' AND status='owed';

-- name: ListOwedChargesForInvoice :many
SELECT id, description, amount_cents FROM charges
WHERE invoice_id = $1 AND status = 'owed' ORDER BY created_at;

-- name: CreateFeeCharge :one
-- The pass-through convenience fee, attached to the invoice being paid.
INSERT INTO charges (tenant_id, holder_user_id, kind, invoice_id, description, amount_cents, gl_code)
VALUES ($1, $2, 'convenience_fee', $3, $4, $5, $6)
RETURNING id;
```

- [ ] **Step 3.2:** `make sqlc` → clean. Inspect the generated row/param structs and note the exact field names for Task 4. **Commit:** `feat(finance): card-payment + refund queries`.

---

### Task 4: finance — checkout create / status / cancel

**Files:** create `backend/internal/finance/checkout.go`.

- [ ] **Step 4.1: sentinels + DTOs** (top of `checkout.go`):

```go
var (
	// ErrPaymentsUnavailable: the town hasn't finished Stripe onboarding (→ 409).
	ErrPaymentsUnavailable = errors.New("online payments unavailable for this municipality")
	// ErrNothingOwed: the invoice has no owed lines (→ 409).
	ErrNothingOwed = errors.New("nothing owed on this invoice")
)

// CheckoutStart is what the boater's browser needs: where to send them.
type CheckoutStart struct {
	URL       string `json:"url"`
	SessionID string `json:"sessionId"`
}

// CheckoutStatus is the success page's poll payload (no PII).
type CheckoutStatus struct {
	Status      string     `json:"status"` // pending | succeeded | failed | refunded
	AmountCents int        `json:"amountCents"`
	InvoiceID   *uuid.UUID `json:"invoiceId"`
}
```

- [ ] **Step 4.2: `StartInvoiceCheckout`** — the core. Signature:

```go
// StartInvoiceCheckout opens a hosted Stripe Checkout session for one open invoice,
// on the MUNICIPALITY'S connected account (direct charge). Holder-scoped: the caller
// must be the invoice's holder (the handler enforces it via the 404 rule). When the
// tenant passes the card fee through, a convenience_fee charge is raised on the same
// invoice first, so the invoice always reflects what is actually being charged.
func (s *Service) StartInvoiceCheckout(ctx context.Context, tid, invoiceID, holderID uuid.UUID, email, origin string) (CheckoutStart, error)
```

Sequence (one `WithTenantTx` for the ledger work; the provider call happens INSIDE it so a
provider failure rolls back the fee charge + pending payment):
1. `s.provider == nil` → `ErrNotConfigured`.
2. Connected account: `s.store.Queries().GetStripeAccountForTenant(ctx, tid)` (non-RLS) → `pgx.ErrNoRows` or `!ChargesEnabled` → `ErrPaymentsUnavailable`.
3. In-tx: `q.GetInvoice(invoiceID)` → `pgx.ErrNoRows` → `billing.ErrInvoiceNotFound`; holder mismatch → `billing.ErrInvoiceNotFound` (no leak); `Status != "open"` → `ErrNothingOwed`.
4. `q.ListOwedChargesForInvoice` → subtotal; `len == 0` → `ErrNothingOwed`.
5. Settings: `q.GetFinanceSettings(tid)` (row-missing → defaults, mirroring `GetSettings`). If `pass_through` **and** a fee GL code is set: `fee := ConvenienceFeeCents(subtotal, bp, fixed)`; when `fee > 0`, resolve the code text (`q.GetGLCode`) and `q.CreateFeeCharge(... "Card processing fee" ...)`; append a line.
6. `q.CreatePendingCardPayment(tid, holderID, subtotal+fee, sessionPlaceholder)` — **note the ordering problem:** the session id isn't known until the provider call. Resolve it by creating the payment row FIRST with the session id we get back — i.e. call the provider *before* the insert but *inside* the tx, passing `Metadata{"invoiceId":…}`; then insert with the real session id and finally `AddMetadata` isn't re-sent (metadata carries the invoice id, which is enough for the webhook; the payment is looked up by session id).
7. Return `CheckoutStart{URL, SessionID}`.

Success/cancel URLs from the caller's `origin` (the handler builds it with the existing `webOrigin(hostFrom(ctx))`): `origin + "/checkout/return?session={CHECKOUT_SESSION_ID}"` and `origin + "/checkout/return?session=…&cancel=1"` — **use Stripe's literal `{CHECKOUT_SESSION_ID}` placeholder in the success URL** so the page can poll without us threading ids.

- [ ] **Step 4.3: `CheckoutStatusFor`** — holder-scoped poll:

```go
func (s *Service) CheckoutStatusFor(ctx context.Context, tid, holderID uuid.UUID, sessionID string) (CheckoutStatus, error)
```
`GetPaymentBySession` → no rows → `billing.ErrInvoiceNotFound` (handler → 404); `HolderUserID != holderID` → same 404; else the status snapshot (invoice id via the payment's charges — `ListChargesForInvoice` isn't keyed by payment, so add the invoice id to the metadata path: simplest is to look up one charge by `payment_id`; if none yet (pending), return nil invoice id).

- [ ] **Step 4.4: `CancelCheckout`** — the cancel-return teardown:

```go
// CancelCheckout abandons an open session when the payer backs out (Stripe emits no
// webhook for that). Idempotent with the expired-webhook path.
func (s *Service) CancelCheckout(ctx context.Context, tid, holderID uuid.UUID, sessionID string) error
```
Look up the payment (holder-scoped, same 404 rule); if not `pending`, return nil (already settled/failed). Best-effort `provider.ExpireCheckoutSession(acct, sessionID)` (ignore its error — the webhook is the backstop), then the shared `failPaymentTx` helper (Task 5) so both paths do exactly the same ledger work.

- [ ] **Step 4.5:** `go build ./...`; **Commit:** `feat(finance): invoice checkout — session create, status, cancel`.

---

### Task 5: Settlement + expiry + refunds (service) — the webhook's engine

**Files:** modify `backend/internal/finance/checkout.go` (settle/fail helpers); create `backend/internal/finance/refunds.go`.

- [ ] **Step 5.1: `SettleCheckout`** — idempotent success path:

```go
// SettleCheckout records a completed Checkout Session: the payment succeeds, every owed
// line of its invoice is paid by card, and the invoice status is re-derived. Idempotent —
// a re-delivered webhook updates 0 rows and returns nil.
func (s *Service) SettleCheckout(ctx context.Context, tid uuid.UUID, sessionID, paymentIntentID string) error
```
One `WithTenantTx`: `GetPaymentBySession` (no rows → nil, ack-and-ignore); `MarkPaymentSucceeded` → 0 rows → return nil (already settled); find the invoice via the fee/owed charges — resolve it from the session metadata is unavailable here, so look it up by **the invoice id stored on the payment's charges**… none exist yet. **Resolution: pass the invoice id explicitly** — the webhook reads it from `session.Metadata["invoiceId"]` (we set it at creation) and hands it to `SettleCheckout(ctx, tid, sessionID, intentID, invoiceID)`. Then `MarkPaymentChargesPaid(paymentID, invoiceID, intentID)` + `billing.SyncInvoiceStatusTx(ctx, q, invoiceID)`.

- [ ] **Step 5.2: `FailCheckout`** — shared by the expired webhook and `CancelCheckout`:

```go
// FailCheckout marks an abandoned session's payment failed and voids ONLY its
// convenience-fee line (the real lines stay owed — the invoice is still due).
func (s *Service) FailCheckout(ctx context.Context, tid uuid.UUID, sessionID string, invoiceID uuid.UUID) error
```
`MarkPaymentFailed` (0 rows → nil), `VoidConvenienceFeeForInvoice`, `SyncInvoiceStatusTx`.

- [ ] **Step 5.3: refunds** (`refunds.go`):

```go
var ErrNotRefundable = errors.New("payment is not refundable")

// RefundPayment fully refunds one payment. Card payments call Stripe on the connected
// account; offline payments (cash/check/other) are record-keeping only — the HM returns
// the money themselves. Either way the ledger flips: payment → refunded, its paid charges
// → refunded, every affected invoice re-derived. Refunding NEVER revokes a permit.
func (s *Service) RefundPayment(ctx context.Context, tid, paymentID, adminID uuid.UUID) error
```
Load via `GetPaymentForRefund`; `status != "succeeded"` → `ErrNotRefundable` (409); unknown → `billing.ErrInvoiceNotFound`→404 (or a dedicated `ErrPaymentNotFound`). For `method=="card"`: require the connected account + `stripe_payment_intent_id` (missing → `ErrNotRefundable`) and call `provider.CreateRefund` **before** the ledger flip (a provider failure must not leave us claiming a refund that didn't happen). Then in one tx: `MarkPaymentRefunded(adminID)` (0 rows → nil, idempotent), `MarkPaymentChargesRefunded` → for each distinct invoice id `SetInvoiceStatus(..., "refunded")` (the derived `invoiceStatusFor` never yields `refunded` by design — this is the one writer).

Plus the webhook-side idempotent confirmation:

```go
// HandleChargeRefunded ingests Stripe's charge.refunded (our own refund's confirmation,
// AND dashboard-initiated refunds we didn't originate). Resolves the payment by intent id.
func (s *Service) HandleChargeRefunded(ctx context.Context, tid uuid.UUID, paymentIntentID string) error
```
Needs `GetPaymentByIntent :one` (add to `payments.sql`, regenerate) → same ledger flip with a nil `refunded_by`.

- [ ] **Step 5.4:** `go build ./...`. **Commit:** `feat(finance): settlement, abandonment + refund orchestration`.

---

### Task 6: Webhook cases + endpoints

**Files:** modify `backend/internal/api/stripe_webhook_handler.go`, `openapi/openapi.yaml`, `backend/internal/api/router.go`; create `backend/internal/api/checkout_handlers.go`.

- [ ] **Step 6.1: webhook** — add a tenant resolver + three cases. Tenant comes from `event.Account` (connected-account id):

```go
// tenantForAccount resolves the connected-account id an event fired on to our tenant.
// tenant_stripe_accounts is the non-RLS platform table (Queries(), never WithTenantTx).
func (s *Server) tenantForAccount(ctx context.Context, acct string) (uuid.UUID, bool)
```
Cases (each unmarshals `event.Data.Raw` into a minimal struct, resolves the tenant, calls the service, logs + 500s only on OUR persistence failure so Stripe retries; unknown tenant/session → 200 ack):
- `checkout.session.completed` → `{ID, PaymentIntent string, Metadata map[string]string}` → `s.finance.SettleCheckout(ctx, tid, sess.ID, sess.PaymentIntent, uuid.MustParse(sess.Metadata["invoiceId"]))` (guard the parse; malformed → 200 ack).
- `checkout.session.expired` → same shape → `FailCheckout`.
- `charge.refunded` → `{PaymentIntent string}` → `HandleChargeRefunded`.

- [ ] **Step 6.2: OpenAPI** — three boater endpoints + one admin:
  - `POST /invoices/{id}/checkout` — `startInvoiceCheckout` → 200 `CheckoutStart {url, sessionId}`; 401; **404** (unknown/not yours); **409** (nothing owed / payments unavailable).
  - `GET /checkout/status` (query `session`, required) — `getCheckoutStatus` → 200 `CheckoutStatus {status, amountCents, invoiceId?}`; 401; 404.
  - `POST /checkout/cancel` (body `{session}`) — `cancelCheckout` → 204; 401; 404.
  - `POST /admin/payments/{id}/refund` — `refundPayment` → 204; 401; 403; 404; **409** (not refundable).
  Also extend the `Invoice` schema with **`payable: boolean`** (computed: status open, balance > 0, and the tenant's `charges_enabled`) so the web can show the Pay button without a second round-trip. Run `make generate`.

- [ ] **Step 6.3: handlers** (`checkout_handlers.go`) — mirror the established idioms (`tenancy.FromContext` + `auth.IdentityFrom` + `id.IsTenantMember()` for boater routes; `adminTenant` for the refund). Map: `finance.ErrNotConfigured`/`ErrPaymentsUnavailable`/`ErrNothingOwed` → 409, `billing.ErrInvoiceNotFound` → 404, `finance.ErrNotRefundable` → 409. Build `origin` via the existing `webOrigin(hostFrom(ctx))`.

- [ ] **Step 6.4: routes** — boater group: `r.Post("/invoices/{id}/checkout", si.StartInvoiceCheckout)`, `r.Get("/checkout/status", si.GetCheckoutStatus)`, `r.Post("/checkout/cancel", si.CancelCheckout)`. Admin group: `r.Post("/admin/payments/{id}/refund", si.RefundPayment)`.

- [ ] **Step 6.5:** `go build ./...`; **Commit:** `feat(finance): checkout endpoints + webhook settlement/expiry/refund cases`.

---

### Task 7: e2e — the whole money loop against the fake

**Files:** create `backend/internal/api/checkout_e2e_test.go`; extend `backend/internal/api/stripe_webhook_e2e_test.go`.

- [ ] **Step 7.1:** `checkout_e2e_test.go` — build on `setupMapAPI` + the `glCodeID`/`completeProfile` helpers; drive the fake provider via `e.fakeStripe`. Scenarios:
  1. **Not connected → 409:** with no `tenant_stripe_accounts` row, `POST /invoices/{id}/checkout` → 409.
  2. **Connect + enable** (`POST /admin/finance/connect`, then `e.fakeStripe.SetFlags(acct, true, true)`), grant a priced type to a holder → an open invoice exists.
  3. **Absorb mode:** start checkout → 200 with a fake URL; the fake session's lines mirror the invoice's owed charges exactly (no fee line); a `payments` row exists `pending`/`card` with the session id; the invoice is unchanged.
  4. **Not yours / unknown → 404** (stranger client; random uuid).
  5. **Settlement:** post a signed `checkout.session.completed` (reuse `stripeSign`, `account` = the connected id, metadata `invoiceId`) → 200; payment `succeeded` with the intent id; every line `paid` with method `card`; invoice `paid`; `GET /checkout/status?session=…` as the holder → `succeeded` (stranger → 404). **Re-deliver the same event → 200 and nothing changes** (idempotency).
  6. **Pass-through fee:** set `PUT /admin/finance-settings` to `pass_through` with a fee GL code; a second priced grant → start checkout → the invoice gains ONE `convenience_fee` charge (amount = `ConvenienceFeeCents(subtotal,…)`, GL = the fee code) and the fake session's last line matches it; the payment amount = subtotal + fee.
  7. **Abandonment:** `POST /checkout/cancel {session}` → 204; payment `failed`; the fee charge `void`; **the original lines stay `owed`** and the invoice is back to `open`; the fake session is marked expired. Then the `checkout.session.expired` webhook for the same session → 200, no further change.
  8. **Refund:** settle another invoice, then `POST /admin/payments/{id}/refund` → 204; the fake recorded the intent; payment/charges `refunded`, invoice `refunded`. Re-refund → 409. Non-admin → 403. A `charge.refunded` webhook for the same intent → 200, no double-flip.
  9. **Offline refund:** record an offline invoice payment (slice-2 endpoint), refund it → 204 with no fake refund recorded (record-keeping only).
- [ ] **Step 7.2:** `go test ./internal/api/ -run 'TestCheckout|TestStripeWebhook' -timeout 900s` → PASS. Then the full backend suite. **Commit:** `test(finance): checkout/settlement/refund e2e against the fake provider`.

---

### Task 8: Web — Pay online, return page, HM refund

**Files:** modify `web/src/pages/InvoiceShow.tsx` (+ test), `web/src/pages/AdminInvoices.tsx` (+ test); create `web/src/pages/CheckoutReturn.tsx` (+ test); modify `web/src/App.tsx`, `backend/internal/webui/embed.go`; fix `web/src/pages/Register.tsx` to honor `?next=`.

- [ ] **Step 8.1: `InvoiceShow` Pay online.** When `invoice.payable`, render a primary **"Pay online"** button above the pay-by-mail card: POSTs `/invoices/{id}/checkout`, then `window.location.assign(data.url)`; a 409 flashes "Online payments aren't set up for this harbor yet — pay by check or cash." Keep the mail instructions visible (paying offline is always allowed). Test: payable → button + POST + redirect (stub `window.location` via `Object.defineProperty`, as `AdminFinances.test.tsx` does); non-payable → no button.
- [ ] **Step 8.2: `CheckoutReturn`** (`/checkout/return`, `RequireAuth`, `usePageTitle("Payment")`): reads `?session=` and `?cancel=`.
  - **cancel=1** → immediately `POST /checkout/cancel {session}`, then show "Payment canceled — your invoice is still open." with a link back to the invoice/`/applications`.
  - otherwise → poll `GET /checkout/status?session=…` every 1.5s (max ~20 tries): `pending` → "Processing your payment…"; `succeeded` → green "Payment received — thank you." + link to the invoice; `failed` → amber "That payment didn't complete." + retry link; a 404 → the generic not-found copy.
  Test: succeeded-on-first-poll, pending→succeeded transition, cancel path POSTs and shows canceled copy.
- [ ] **Step 8.3: HM refund** in `InvoicesView`: a paid invoice row gains a **Refund** button → `window.confirm` naming the amount + that it refunds the whole payment and does NOT revoke any permit → `POST /admin/payments/{id}/refund`. **The invoice row needs the payment id** — add `paymentId` to the `Invoice` schema (populated from the invoice's charges' `payment_id`, nullable) in Task 6's OpenAPI step, or fetch the detail on demand; prefer the schema field. 409 → "That payment isn't refundable." Test: confirm → POST → refetch.
- [ ] **Step 8.4: `?next=` fix** — `Register.tsx` currently hard-navigates to `/`. Hoist `safeNext` out of `Login.tsx` into `web/src/auth/safeNext.ts` (shared), use it in both, and have Register navigate to `next`. Test: `/register?next=/invoices/x` lands on the target after registering. (This is the checkout sign-in detour's groundwork and a standalone bug fix.)
- [ ] **Step 8.5:** routes (`/checkout/return` in `App.tsx` under `RequireAuth`) + `webui` routeTable entry `{[]string{"checkout","return"}, "Payment", …}`. Full web suite + build → PASS. **Commit:** `feat(finance): pay-online button, checkout return page, HM refunds; register honors ?next=`.

---

### Task 9: Docs, checklist, gate

- [ ] **Step 9.1: CLAUDE.md** — extend the finance section with **"Online invoice payment (slice 3a, built)"**: direct charges on the connected account, the locked semantics list (holder-only, payable conditions, fee-as-a-real-charge, idempotency keys, abandonment voids only the fee, whole-payment refunds that never revoke), the three provider methods, the webhook cases + tenant-by-account resolution, endpoints, web surfaces, and the tests. Note `payable`/`paymentId` on the `Invoice` schema.
- [ ] **Step 9.2: `docs/prod-launch-checklist.md`** — replace section E's placeholders with the real slice-3a staging items (test-card payment end to end, fee line, cancel restores the invoice, refund in test mode, dashboard-initiated refund follows, webhook deliveries 200 in the Stripe test dashboard) and move the "Checkout Sessions (write) + Refunds (write)" key-permission item into section B's preflight (it now blocks this push, not a later one).
- [ ] **Step 9.3: gate** — `cd backend && go test ./... -timeout 1500s` (ignore the known ingest failure) + `pnpm --filter web test -- --run` + `pnpm --filter web build`. **Commit:** `docs(finance): CLAUDE.md + launch checklist for slice 3a`.

---

## Out of scope (slice 3b and beyond)
The cart, instant-purchase permit types, `pending_payment` applications + the capacity guard (`permitTypeFull`/`SpotHasActivePermit` must union pending applications), auto-grant on payment with a system actor, multi-item/mixed checkout, the checkout sign-in gate UI, partial payments/refunds, disputes, ACH.
