# Refund email + permit activity record (spec slice 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A boater gets an email when a refund lands in full, and the permit page shows one activity record: status changes, audit actions, payments, refunds and emails, newest first.

**Architecture:** `finance.Service` reports "this payment just became refunded" through an injected notifier that fires AFTER the transaction commits (the same injection pattern as `SetCardPaymentsAvailable`); `applications.Service` owns the email, because it holds the tracked-mail chokepoint. The activity record is a read-only composition of four tables that already exist (`permit_application_events`, `payments` + `payment_refunds`, `email_messages`) done by one pure, unit-tested function; three new sqlc queries feed it. **No migration.** Nothing new is written to the database.

**Tech Stack:** Go (chi, pgx, sqlc, oapi-codegen), PostgreSQL RLS, React + Vite + TS, Vitest + RTL + MSW.

**Spec:** `docs/superpowers/specs/2026-09-28-payment-methods-and-activity-design.md`, decision 6 and delivery slice 4. Slices 1–3 (channel column, per-method fees, pay at apply) are NOT part of this plan and nothing here may depend on them.

**Conventions:** OpenAPI first (`make generate`); sqlc only; tests in the same change; CLAUDE.md **and `docs/prod-launch-checklist.md`** updated in the same change (convention #12). Write new text in Simplified Technical English. Gate = `cd backend && go test ./... -timeout 1500s` + `pnpm --filter web test` + `pnpm --filter web build`. Known pre-existing failure to ignore: `internal/ingest TestOverviewRenderE2E` (local GDAL).

**Local tool paths:** `sqlc` and `oapi-codegen` are in `$(go env GOPATH)/bin`, so run codegen as `PATH="$(go env GOPATH)/bin:$PATH" make generate` from the repo root. Integration tests need `HARBOR_TEST_DATABASE_URL=postgres://arelenglish@localhost:5433/postgres?sslmode=disable` with the pg17 server up (`pg_ctl -D /opt/homebrew/var/postgresql@17 -o "-p 5433" start`).

---

## Semantics locked by this plan

- **The refund email is sent once, when coverage is authoritatively full.** The signal is the guarded `MarkPaymentRefunded` update flipping a payment `succeeded → refunded` (1 row). A pending, `requires_action`, failed, canceled or PARTIAL refund sends nothing. A re-delivered webhook updates 0 rows and sends nothing. If a failed refund restores the ledger and a later attempt succeeds, the payment flips again and a second email is correct: the money went back a second time.
- **The email fires AFTER the commit,** never inside the transaction, like every other applicant email. A mail failure never rolls back money.
- **Offline refunds email too.** The harbormaster marking a cash or check payment refunded is a real refund to the boater; the copy says how that kind of refund is returned.
- **The link host comes from the tenant's primary domain** (`GetTenantPrimaryHost`), not from the request: the Stripe webhook has no tenant host, and a dashboard-initiated refund arrives that way. No host on file ⇒ the email has no button.
- **The activity record is read-only and composed, never stored.** Its rows come from `permit_application_events` (status + audit), `payments` (`succeeded`/`refunded` only; pending and failed attempts are noise until slice 2 gives them a state), `payment_refunds` (`pending`/`requires_action` → "in progress"; a `succeeded` component on a payment that is NOT yet `refunded` → "partial"; `failed`/`canceled` → omitted), and `email_messages` matched by permit id OR application id.
- **The refunded payment row is the authority for "refunded".** A `succeeded` `payment_refunds` row on a payment already at `status='refunded'` is NOT listed again; the refund entry comes from the payment row (`refunded_at`, `refunded_by`). Otherwise every card refund would show twice.
- **Delivery telemetry (delivered/opened/clicked/bounced) is admin-only,** as it is on the workspace. The holder sees that an email was sent and its subject, nothing about opens. **The harbormaster's transition notes are admin-only too:** the composer takes one `forAdmin` flag that adds both. The audit actions (revoke, renew, assign number) write their notes in code, so those are shown to everyone: a renewal shows its new term, an assigned number shows the number. (Gate on the ACTION, not the actor: a renewal is stamped with the applicant actor and an assigned number with the admin actor.) Until this slice those notes appeared only on the admin workspace, and a rejection note is not written for the resident. (Decided at the Task 4 quality review; the Task 4 listing below still says `includeDelivery` — the committed code uses `forAdmin`.)
- **Newest first,** stable for equal timestamps.
- **Actors are `applicant` | `harbormaster` | `system`.** The events table says `admin`; the record says `harbormaster`, because the reader is a resident.

## File structure

**New**
- `backend/internal/applications/refund_email.go` — `SendRefundEmail` + the pure `refundEmailBody`
- `backend/internal/applications/refund_email_test.go` — the pure copy test
- `backend/internal/applications/activity.go` — `ActivityEntry`, `ListPermitActivity`, the pure `composeActivity`
- `backend/internal/applications/activity_test.go` — ordering, sentences, telemetry gating, duplicate suppression
- `backend/internal/api/permit_activity_e2e_test.go` — grant → pay offline → refund → the record + the refund email
- `web/src/pages/PermitShow.test.tsx` — two new cases (existing file)

**Modified**
- `backend/queries/payments.sql` — `GetPaymentForRefundEmail`, `ListChargesForPayment`, `ListPaymentsForPermitRecord`, `ListRefundsForPermitRecord`
- `backend/queries/email_tracking.sql` — `ListEmailMessagesForRecord`
- `backend/internal/finance/service.go` — `onRefunded` + `SetRefundNotifier` + `notifyRefunded`
- `backend/internal/finance/refunds.go` — `applyRefundTx`/`reconcileRefundCoverageTx` return `applied`; every caller notifies post-commit
- `backend/cmd/server/main.go` — wire `financesvc.SetRefundNotifier(appsvc.SendRefundEmail)`
- `backend/internal/api/map_e2e_test.go` — the same wiring for the shared e2e environment
- `backend/internal/api/checkout_e2e_test.go` — refund-email counts through the card refund lifecycle
- `openapi/openapi.yaml` — `ActivityEntry` + `PermitView.activity`
- `backend/internal/api/application_handlers.go` — `GetPermitView` composes activity; `permitRecordToAPI` maps it
- `web/src/pages/PermitShow.tsx` — the Activity section
- `CLAUDE.md`, `docs/prod-launch-checklist.md`

---

### Task 1: The refund notifier in `finance` (post-commit, once per full refund)

**Files:**
- Modify: `backend/internal/finance/service.go:46-53`
- Modify: `backend/internal/finance/refunds.go`
- Test: `backend/internal/finance/refund_notify_test.go` (new, pure)

- [ ] **Step 1: Write the failing test for the nil-safe notifier**

Create `backend/internal/finance/refund_notify_test.go`:

```go
package finance

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// notifyRefunded fires only when a payment actually flipped to refunded, and an unwired
// service is a safe no-op.
func TestNotifyRefundedFiresOnlyWhenApplied(t *testing.T) {
	s := &Service{}
	tid, pid := uuid.New(), uuid.New()

	s.notifyRefunded(context.Background(), tid, pid, true) // unwired: must not panic

	var got []uuid.UUID
	s.SetRefundNotifier(func(_ context.Context, gotTenant, gotPayment uuid.UUID) {
		if gotTenant != tid {
			t.Fatalf("tenant: got %s want %s", gotTenant, tid)
		}
		got = append(got, gotPayment)
	})
	s.notifyRefunded(context.Background(), tid, pid, false)
	if len(got) != 0 {
		t.Fatalf("applied=false must not notify, got %v", got)
	}
	s.notifyRefunded(context.Background(), tid, pid, true)
	if len(got) != 1 || got[0] != pid {
		t.Fatalf("applied=true must notify once with the payment id, got %v", got)
	}
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd backend && go test ./internal/finance -run TestNotifyRefundedFiresOnlyWhenApplied`
Expected: FAIL to compile — `s.notifyRefunded undefined`, `s.SetRefundNotifier undefined`.

- [ ] **Step 3: Add the field, setter and helper to `service.go`**

Replace the `Service` struct + `NewService` in `backend/internal/finance/service.go` with:

```go
type Service struct {
	store    *db.Store
	provider PaymentProvider // nil ⇒ online payments not configured
	// onRefunded is called AFTER the transaction that flipped a payment to refunded has
	// committed, once per flip. Injected (the applications package owns applicant email),
	// mirroring applications.SetCardPaymentsAvailable in the other direction. Nil ⇒ no-op.
	onRefunded func(ctx context.Context, tenantID, paymentID uuid.UUID)
}

func NewService(store *db.Store, provider PaymentProvider) *Service {
	return &Service{store: store, provider: provider}
}

// SetRefundNotifier wires what happens after a payment becomes fully refunded (the refund
// email). It runs post-commit and best-effort: it can never roll money back.
func (s *Service) SetRefundNotifier(fn func(ctx context.Context, tenantID, paymentID uuid.UUID)) {
	s.onRefunded = fn
}

// notifyRefunded is the nil-safe, applied-gated call. Callers pass the `applied` result of
// applyRefundTx so a re-delivered webhook (0 rows updated) never emails twice.
func (s *Service) notifyRefunded(ctx context.Context, tenantID, paymentID uuid.UUID, applied bool) {
	if applied && s.onRefunded != nil {
		s.onRefunded(ctx, tenantID, paymentID)
	}
}
```

Add `"context"` and `"github.com/google/uuid"` to the imports if they are not already there (check the file's import block first).

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd backend && go test ./internal/finance -run TestNotifyRefundedFiresOnlyWhenApplied`
Expected: PASS

- [ ] **Step 5: Thread `applied` through `refunds.go`**

In `backend/internal/finance/refunds.go`, make these exact edits.

`applyRefundTx` and `restoreRefundTx` and `reconcileRefundCoverageTx` change signature to return `(bool, error)`; the bool is true only when THIS call flipped the payment:

```go
func (s *Service) reconcileRefundCoverageTx(ctx context.Context, q *gen.Queries, paymentID uuid.UUID, paymentAmount int32, actor *uuid.UUID) (bool, error) {
	total, err := q.SucceededPaymentRefundTotal(ctx, paymentID)
	if err != nil {
		return false, err
	}
	if total >= int64(paymentAmount) {
		return s.applyRefundTx(ctx, q, paymentID, actor)
	}
	return false, s.restoreRefundTx(ctx, q, paymentID)
}

// applyRefundTx flips the payment and its lines to refunded. It reports whether the flip
// happened HERE: MarkPaymentRefunded is guarded to status='succeeded', so a re-delivered
// event updates 0 rows and reports false — that is what stops a second refund email.
func (s *Service) applyRefundTx(ctx context.Context, q *gen.Queries, paymentID uuid.UUID, adminID *uuid.UUID) (bool, error) {
	n, err := q.MarkPaymentRefunded(ctx, gen.MarkPaymentRefundedParams{ID: paymentID, RefundedBy: pgUUIDp(adminID)})
	if err != nil {
		return false, err
	}
	if n == 0 {
		return false, nil
	}
	invoiceIDs, err := q.MarkPaymentChargesRefunded(ctx, pgUUIDv(paymentID))
	if err != nil {
		return false, err
	}
	return true, syncRefundInvoices(ctx, q, invoiceIDs)
}
```

`restoreRefundTx` keeps returning `error` only (unchanged body).

`applyRefund` (the offline path) notifies after commit:

```go
func (s *Service) applyRefund(ctx context.Context, tid, paymentID uuid.UUID, adminID *uuid.UUID) error {
	var applied bool
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		var e error
		applied, e = s.applyRefundTx(ctx, q, paymentID, adminID)
		return e
	})
	if err != nil {
		return err
	}
	s.notifyRefunded(ctx, tid, paymentID, applied)
	return nil
}
```

`recordRefundResult`: declare `var applied bool` beside `storedStatus`; the last line of the closure becomes

```go
		applied, err = s.reconcileRefundCoverageTx(ctx, q, payment.ID, payment.AmountCents, nullableActor(updated.RequestedBy))
		return err
```

and after the `WithTenantTx` call, before `return storedStatus, err`:

```go
	if err == nil {
		s.notifyRefunded(ctx, tid, prepared.paymentID, applied)
	}
	return storedStatus, err
```

`failRefundAttempt`: same shape — `var applied bool` before the tx, the closure's last statement becomes `applied, err = s.reconcileRefundCoverageTx(...); return err`, then after the tx:

```go
	if err != nil {
		return err
	}
	s.notifyRefunded(ctx, tid, prepared.paymentID, applied)
	return nil
```

(Restructure the function so `err` from `WithTenantTx` is captured in a variable rather than returned directly.)

`HandleRefundEvent`: hoist two variables above the tx and notify after it:

```go
	var applied bool
	var paymentID uuid.UUID
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		payment, err := q.GetPaymentByIntentForRefund(ctx, strPtr(event.PaymentIntentID))
		...
		paymentID = payment.ID
		...
		// dashboard branch:
			applied, err = s.reconcileRefundCoverageTx(ctx, q, payment.ID, payment.AmountCents, nullableActor(created.RequestedBy))
			return err
		...
		// known-attempt branch (last lines):
		applied, err = s.reconcileRefundCoverageTx(ctx, q, payment.ID, payment.AmountCents, nullableActor(updated.RequestedBy))
		return err
	})
	if err != nil {
		return err
	}
	s.notifyRefunded(ctx, tid, paymentID, applied)
	return nil
```

Every early `return nil` inside the closure leaves `applied` false, which is correct.

- [ ] **Step 6: Build and run the finance package**

Run: `cd backend && go build ./... && go test ./internal/finance`
Expected: builds; PASS (the refund tests in this package use the fake and do not depend on the notifier).

- [ ] **Step 7: Commit**

```bash
git add backend/internal/finance/service.go backend/internal/finance/refunds.go backend/internal/finance/refund_notify_test.go
git commit -m "feat(finance): report a fully refunded payment after the commit

The refund email needs one signal: the guarded succeeded→refunded flip.
applyRefundTx now says whether it made that flip, and every caller passes
the answer to an injected notifier after its transaction commits. A
re-delivered webhook updates 0 rows and notifies nothing.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: The queries (sqlc)

**Files:**
- Modify: `backend/queries/payments.sql` (append)
- Modify: `backend/queries/email_tracking.sql` (append)

- [ ] **Step 1: Append to `backend/queries/payments.sql`**

```sql
-- name: GetPaymentForRefundEmail :one
-- What the refund email needs about the payment itself; the covered lines come from
-- ListChargesForPayment. Read post-commit in its own tenant tx.
SELECT p.id, p.amount_cents, p.method, p.holder_user_id,
       u.email AS holder_email
FROM payments p
JOIN users u ON u.id = p.holder_user_id
WHERE p.id = $1 AND p.status = 'refunded';  -- a later refund-failed webhook can restore the ledger; then no row ⇒ no email

-- name: ListChargesForPayment :many
-- Every line a payment settled (the convenience fee included — it was paid and refunded
-- too), with the invoice reference parts. A pre-invoice charge has no invoice, hence the
-- LEFT JOIN and the COALESCE (0 = no invoice).
SELECT c.description, c.amount_cents, c.invoice_id, c.permit_id, c.application_id,
       COALESCE(i.invoice_number, 0)::int AS invoice_number, i.issued_at
FROM charges c
LEFT JOIN invoices i ON i.id = c.invoice_id
WHERE c.payment_id = $1
ORDER BY c.created_at, c.id;

-- name: ListPaymentsForPermitRecord :many
-- Settled payments that touched a permit record (matched through its charges, by permit
-- id OR application id, like ListChargesForPermitRecord). Pending and failed attempts are
-- left out: they carry no user-facing state until the per-method payment slice.
-- DISTINCT ON collapses a payment that covered several of the record's lines to one row.
SELECT DISTINCT ON (p.id)
       p.id, p.amount_cents, p.method, p.status, p.reference,
       p.created_at, p.succeeded_at, p.refunded_at,
       ri.display_name AS recorded_by_name,
       fi.display_name AS refunded_by_name
FROM payments p
JOIN charges c ON c.payment_id = p.id
LEFT JOIN users ru ON ru.id = p.recorded_by
LEFT JOIN identities ri ON ri.id = ru.identity_id
LEFT JOIN users fu ON fu.id = p.refunded_by
LEFT JOIN identities fi ON fi.id = fu.identity_id
WHERE p.status IN ('succeeded', 'refunded')
  AND ((sqlc.narg(permit_id)::uuid IS NOT NULL AND c.permit_id = sqlc.narg(permit_id))
    OR (sqlc.narg(application_id)::uuid IS NOT NULL AND c.application_id = sqlc.narg(application_id)))
ORDER BY p.id; -- the caller sorts by time

-- name: ListRefundsForPermitRecord :many
-- Refund attempts on the payments of a permit record. The composer decides which to show:
-- a succeeded attempt on an already-refunded payment is NOT listed again (the payment row
-- is the authority), an in-flight one reads "in progress", a failed one is omitted.
SELECT r.id, r.payment_id, r.amount_cents, r.status, r.source, r.created_at, r.updated_at,
       i.display_name AS requested_by_name
FROM payment_refunds r
LEFT JOIN users u ON u.id = r.requested_by
LEFT JOIN identities i ON i.id = u.identity_id
WHERE r.payment_id IN (
  SELECT c.payment_id FROM charges c
  WHERE c.payment_id IS NOT NULL
    AND ((sqlc.narg(permit_id)::uuid IS NOT NULL AND c.permit_id = sqlc.narg(permit_id))
      OR (sqlc.narg(application_id)::uuid IS NOT NULL AND c.application_id = sqlc.narg(application_id)))
)
ORDER BY r.created_at, r.id;
```

- [ ] **Step 2: Append to `backend/queries/email_tracking.sql`**

```sql
-- name: ListEmailMessagesForRecord :many
-- Every tracked email about a permit record, matched by permit id OR application id: a
-- status email links by application, the invoice and refund emails link by whichever the
-- first covered line carries, and the granted email carries both.
SELECT id, kind, subject, recipient_email, created_at,
       delivered_at, open_count, click_count, bounced_at
FROM email_messages
WHERE (sqlc.narg(permit_id)::uuid IS NOT NULL AND permit_id = sqlc.narg(permit_id))
   OR (sqlc.narg(application_id)::uuid IS NOT NULL AND application_id = sqlc.narg(application_id))
ORDER BY created_at, id;
```

- [ ] **Step 3: Regenerate and build**

Run: `PATH="$(go env GOPATH)/bin:$PATH" make sqlc && cd backend && go build ./...`
Expected: `internal/db/gen/payments.sql.go` and `email_tracking.sql.go` gain the five functions; the build is green. If `make sqlc` is not a target, run `cd backend && $(go env GOPATH)/bin/sqlc generate`.

Check the generated parameter/row types before writing Task 3 (they decide the Go you write):
`grep -n "ListPaymentsForPermitRecordRow struct" -A 12 backend/internal/db/gen/payments.sql.go`. Expect `RecordedByName *string`, `RefundedByName *string`, `SucceededAt pgtype.Timestamptz`, `RefundedAt pgtype.Timestamptz`, and in `ListChargesForPaymentRow` `InvoiceNumber int32`, `IssuedAt pgtype.Timestamptz`, `InvoiceId pgtype.UUID`.

- [ ] **Step 4: Commit**

```bash
git add backend/queries/payments.sql backend/queries/email_tracking.sql backend/internal/db/gen
git commit -m "feat(db): queries for the refund email and the permit activity record

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: The refund email (`applications`)

**Files:**
- Create: `backend/internal/applications/refund_email.go`
- Create: `backend/internal/applications/refund_email_test.go`
- Modify: `backend/internal/applications/email.go` (add `tenantHost`)

- [ ] **Step 1: Write the failing pure test**

Create `backend/internal/applications/refund_email_test.go`:

```go
package applications

import (
	"strings"
	"testing"
)

// The refund copy states the amount, the invoice, the town, and how THAT kind of payment
// comes back. A card refund names the card and the bank delay; an offline one names the
// office, because there is no card for the money to return to.
func TestRefundEmailBody(t *testing.T) {
	card := strings.Join(refundEmailBody(74182, "card", "2026-0003", "Provincetown Harbor"), "\n")
	for _, want := range []string{"We refunded $741.82 to you for invoice 2026-0003 from Provincetown Harbor.", "card you paid with", "5 to 10 business days"} {
		if !strings.Contains(card, want) {
			t.Fatalf("card body missing %q:\n%s", want, card)
		}
	}
	if strings.Contains(card, "office") {
		t.Fatalf("a card refund must not point at the office:\n%s", card)
	}

	check := strings.Join(refundEmailBody(5000, "check", "", "Gloucester"), "\n")
	for _, want := range []string{"We refunded $50.00 to you from Gloucester.", "your check payment", "harbormaster's office"} {
		if !strings.Contains(check, want) {
			t.Fatalf("check body missing %q:\n%s", want, check)
		}
	}
	if strings.Contains(check, "invoice") {
		t.Fatalf("no invoice reference ⇒ no invoice clause:\n%s", check)
	}

	other := strings.Join(refundEmailBody(100, "other", "", "Town"), "\n")
	if !strings.Contains(other, "your payment") || strings.Contains(other, "your other payment") {
		t.Fatalf("an 'other' method must read as a plain payment:\n%s", other)
	}
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd backend && go test ./internal/applications -run TestRefundEmailBody`
Expected: FAIL to compile — `refundEmailBody undefined`.

- [ ] **Step 3: Write `refund_email.go`**

```go
package applications

import (
	"context"
	"errors"
	"fmt"
	"log"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/email"
)

// SendRefundEmail tells the holder that a payment came back to them in full. The finance
// service calls it AFTER the transaction that flipped the payment to refunded commits, and
// only for that flip — a pending, failed or partial refund never reaches here, so this email
// never tells a boater their money is back before it is. Best-effort, like every applicant
// email; kind "refund", tracked (it is money evidence in the email-activity audit).
//
// The link host is the tenant's primary domain, not a request host: a refund issued from the
// Stripe dashboard arrives through the webhook, which has no tenant host at all.
func (s *Service) SendRefundEmail(ctx context.Context, tenantID, paymentID uuid.UUID) {
	var p gen.GetPaymentForRefundEmailRow
	var lines []gen.ListChargesForPaymentRow
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		var e error
		if p, e = q.GetPaymentForRefundEmail(ctx, paymentID); e != nil {
			return e
		}
		lines, e = q.ListChargesForPayment(ctx, pgUUID(&paymentID))
		return e
	})
	if errors.Is(err, pgx.ErrNoRows) {
		// The ledger moved on before we read it (a refund-failed webhook restored the
		// payment). Saying nothing is the correct outcome, not an error.
		return
	}
	if err != nil {
		log.Printf("refund email: payment %s: %v", paymentID, err)
		return
	}
	if p.HolderEmail == "" {
		return
	}
	brand := s.brandForTenant(ctx, tenantID)

	// The invoice reference and the record linkage come from the first covered line that
	// has them (an invoice email does the same — email_messages has no invoice FK).
	var invoiceRef string
	var invoiceID *uuid.UUID
	meta := emailMeta{Kind: "refund", RecipientUserID: &p.HolderUserID}
	for _, l := range lines {
		if invoiceID == nil && l.InvoiceID.Valid && l.InvoiceNumber > 0 {
			id := uuid.UUID(l.InvoiceID.Bytes)
			invoiceID = &id
			invoiceRef = billing.InvoiceReference(l.IssuedAt.Time, int(l.InvoiceNumber))
		}
		if meta.ApplicationID == nil && l.ApplicationID.Valid {
			id := uuid.UUID(l.ApplicationID.Bytes)
			meta.ApplicationID = &id
		}
		if meta.PermitID == nil && l.PermitID.Valid {
			id := uuid.UUID(l.PermitID.Bytes)
			meta.PermitID = &id
		}
	}

	body := refundEmailBody(int(p.AmountCents), p.Method, invoiceRef, brand.Name)
	// Spell the lines out, so the holder can match the refund to their own record.
	items := make([]string, 0, len(lines))
	for _, l := range lines {
		items = append(items, fmt.Sprintf("%s — $%.2f", l.Description, float64(l.AmountCents)/100))
	}
	if len(items) > 0 {
		body = append(body[:1], append(items, body[1:]...)...)
	}

	var btn *email.Button
	if host := s.tenantHost(ctx, tenantID); host != "" && invoiceID != nil {
		btn = &email.Button{Text: "View invoice", URL: s.invoiceLink(host, *invoiceID)}
	}
	amount := fmt.Sprintf("$%.2f", float64(p.AmountCents)/100)
	s.sendRendered(ctx, tenantID, p.HolderEmail, "Refund of "+amount+" — "+brand.Name, email.Message{
		Brand:     brand,
		Preheader: "We refunded " + amount + " to you.",
		Heading:   "Refund issued",
		Body:      body,
		Button:    btn,
	}, meta)
}

// refundEmailBody is the copy, pure so it is checkable without a database. The first line
// states the amount, the invoice (when known) and the town; the last line says how THIS
// kind of payment comes back. A card refund returns to the card; an offline refund is
// handled by the office, because there is no card for the money to return to.
func refundEmailBody(amountCents int, method, invoiceRef, town string) []string {
	amount := fmt.Sprintf("$%.2f", float64(amountCents)/100)
	first := "We refunded " + amount + " to you"
	if invoiceRef != "" {
		first += " for invoice " + invoiceRef
	}
	first += " from " + town + "."
	var how string
	switch method {
	case "card":
		how = "The money goes back to the card you paid with. Your bank can take 5 to 10 business days to show it."
	default:
		how = "The harbormaster's office recorded the refund of " + offlinePaymentNoun(method) + ". Contact the office if you have a question about how it is returned."
	}
	return []string{first, how}
}

// offlinePaymentNoun names an offline payment in a sentence: "your check payment",
// "your cash payment", or the plain "your payment" for the catch-all method.
func offlinePaymentNoun(method string) string {
	switch method {
	case "cash", "check":
		return "your " + method + " payment"
	default:
		return "your payment"
	}
}
```

Add `tenantHost` to `backend/internal/applications/email.go`, next to `invoiceLink`:

```go
// tenantHost is the host for a link when no request host is known — the tenant's primary
// domain. Used by emails that can originate from a webhook (a refund issued from the Stripe
// dashboard), which carries no tenant host. Empty when the tenant has no domain on file, and
// the caller then omits the button rather than link to nowhere.
func (s *Service) tenantHost(ctx context.Context, tenantID uuid.UUID) string {
	h, err := s.store.Queries().GetTenantPrimaryHost(ctx, tenantID)
	if err != nil {
		return ""
	}
	return h
}
```

- [ ] **Step 4: Run the test and build**

Run: `cd backend && go test ./internal/applications -run TestRefundEmailBody && go build ./...`
Expected: PASS; build green. If the generated row field is `InvoiceId` rather than `InvoiceID` (sqlc's default naming), use the generated spelling.

- [ ] **Step 5: Wire the notifier in `main.go` and the e2e environment**

In `backend/cmd/server/main.go`, directly after the `appsvc.SetCardPaymentsAvailable(...)` block:

```go
	// A payment that comes back in full emails the holder. Fires after the commit, never
	// inside it; a refund from the Stripe dashboard takes this path too (via the webhook).
	financesvc.SetRefundNotifier(appsvc.SendRefundEmail)
```

In `backend/internal/api/map_e2e_test.go` (`setupMapAPI`), split the inline constructor calls so both services are variables and wired the same way. Replace the `srv := api.NewServer(...)` line with:

```go
	appsvc := applications.NewService(store, mail, func(host string) string { return "http://" + host + "/reset" }, billing.NewService(store))
	financesvc := finance.NewService(store, fakeStripe)
	financesvc.SetRefundNotifier(appsvc.SendRefundEmail)
	srv := api.NewServer(store, authsvc, sessions, spatial.NewService(store), appsvc, platform.NewService(store, permits.NewService(store), vesselsvc, profilesvc), permits.NewService(store), billing.NewService(store), vesselsvc, profilesvc, ingestsvc, documents.NewService(store, blob), financesvc, "test-webhook-secret", "stripe-test-secret")
```

(`server_test.go`, `auth_e2e_test.go` and `stripe_webhook_e2e_test.go` build their own servers without the notifier; leave them — nothing in those tests refunds.)

- [ ] **Step 6: Assert the email through the card refund lifecycle (`checkout_e2e_test.go`)**

The existing test already walks: pending attempt A → `refund.updated succeeded` → `refund.failed A` (restores) → definitive rejection → retry B succeeds → stale failed-A replay. Add a helper at the bottom of `backend/internal/api/checkout_e2e_test.go`:

```go
// refundEmails counts the refund emails recorded for the tenant — the signal that the
// holder was told their money is back. Read from the tracked email_messages row rather than
// the mailer, so the count also proves the send was recorded for the activity record.
func refundEmails(t *testing.T, e *mapEnv) int {
	t.Helper()
	var n int
	if err := e.superPool.QueryRow(context.Background(),
		`SELECT count(*) FROM email_messages WHERE kind='refund' AND tenant_id=$1`, e.tenantID).Scan(&n); err != nil {
		t.Fatalf("count refund emails: %v", err)
	}
	return n
}
```

Then insert assertions at these points in the refund section (search for the quoted `t.Fatalf` messages to place them):

1. After `"retried provider result should attach without settling"` (attempt A is `pending`):
   ```go
   if n := refundEmails(t, e); n != 0 {
   	t.Fatalf("a pending refund must not email the holder, got %d", n)
   }
   ```
2. After `"succeeded refund should settle ledger"`:
   ```go
   if n := refundEmails(t, e); n != 1 {
   	t.Fatalf("full authoritative coverage must email the holder exactly once, got %d", n)
   }
   ```
3. After `"failed refund must restore paid ledger"`:
   ```go
   if n := refundEmails(t, e); n != 1 {
   	t.Fatalf("a restored ledger sends nothing, got %d", n)
   }
   ```
4. After `"failed attempt should produce a distinct retry"` (attempt B succeeded, the payment flipped again):
   ```go
   if n := refundEmails(t, e); n != 2 {
   	t.Fatalf("a second full refund is a second email, got %d", n)
   }
   ```
5. After `"stale failure A must not undo successful retry B"`:
   ```go
   if n := refundEmails(t, e); n != 2 {
   	t.Fatalf("a stale replay must not email again, got %d", n)
   }
   ```

Also, in the dashboard-partials section that follows ("Dashboard partial refunds remain component attempts"), read that block and add one assertion right after the FIRST partial component is ingested (before cumulative coverage is full): the count must be unchanged, and one after the second component completes coverage: the count must have risen by exactly one. Use the same helper. Read the block before choosing numbers: `evt_part_1` changes nothing, `evt_part_2` completes coverage (+1), `evt_part_1_failed` restores the ledger (no change), and `evt_part_3` completes coverage AGAIN (+1 more). So after part_3 the count is +2 from the block's start, and each assertion message must name the step.

- [ ] **Step 7: Run the checkout e2e**

Run: `cd backend && HARBOR_TEST_DATABASE_URL=postgres://arelenglish@localhost:5433/postgres?sslmode=disable go test ./internal/api -run TestCheckoutE2E -timeout 600s`
(Confirm the test's real name with `grep -n "^func Test" internal/api/checkout_e2e_test.go` first.)
Expected: PASS with the new counts. If step 4's count is 1 rather than 2, check `FakeProvider`'s default refund status (`SetNextRefundStatus("pending")` was used for attempt A; retry B should return `succeeded` by default) — the assertion is right, the setup is what to read.

- [ ] **Step 8: Commit**

```bash
git add backend/internal/applications/refund_email.go backend/internal/applications/refund_email_test.go backend/internal/applications/email.go backend/cmd/server/main.go backend/internal/api/map_e2e_test.go backend/internal/api/checkout_e2e_test.go
git commit -m "feat(email): tell the holder when a refund lands in full

Sent once per succeeded→refunded flip, after the commit, for card and
offline refunds alike. A pending, failed or partial refund sends nothing,
and a re-delivered webhook cannot send twice. The link host is the tenant's
primary domain, because a dashboard refund arrives with no request host.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 4: The activity composer (pure) + service read

**Files:**
- Create: `backend/internal/applications/activity.go`
- Create: `backend/internal/applications/activity_test.go`

- [ ] **Step 1: Write the failing pure tests**

Create `backend/internal/applications/activity_test.go`:

```go
package applications

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func ts(h int) time.Time { return time.Date(2026, 9, 1, h, 0, 0, 0, time.UTC) }

func strp(s string) *string { return &s }

// The record lists everything newest first, in plain sentences, with the reader's names
// for the actors (the events table says "admin"; a resident reads "harbormaster").
func TestComposeActivityOrdersNewestFirstWithSentences(t *testing.T) {
	events := []ApplicationEventDTO{
		{FromStatus: nil, ToStatus: "submitted", ActorKind: "applicant", ActorName: "Jane", CreatedAt: ts(1)},
		{FromStatus: strp("submitted"), ToStatus: "granted", ActorKind: "admin", ActorName: "Boss", CreatedAt: ts(3)},
		{FromStatus: nil, ToStatus: eventPermitRevoked, ActorKind: "admin", ActorName: "Boss", Note: "permit revoked", CreatedAt: ts(9)},
	}
	payments := []activityPayment{
		{ID: uuid.New(), AmountCents: 72000, Method: "card", Status: "refunded", At: ts(5), RefundedAt: ts(7), RefundedByName: "Boss"},
		{ID: uuid.New(), AmountCents: 1000, Method: "check", Status: "succeeded", Reference: "#555", At: ts(4), RecordedByName: "Boss"},
	}
	emails := []EmailRecordDTO{
		{Kind: "status_granted", Subject: "Mooring permit application update", RecipientEmail: "jane@x", CreatedAt: ts(3).Add(time.Second)},
	}
	got := composeActivity(events, payments, nil, emails, false)

	wantSummaries := []string{
		"Permit revoked",                     // 09:00
		"Refunded $720.00",                   // 07:00 (from the payment row)
		"Paid $720.00 by card",               // 05:00
		"Harbormaster recorded a $10.00 check payment", // 04:00
		"Mooring permit application update",  // 03:00:01 (email)
		"Permit granted",                     // 03:00
		"Application submitted",              // 01:00
	}
	if len(got) != len(wantSummaries) {
		t.Fatalf("got %d entries, want %d: %+v", len(got), len(wantSummaries), got)
	}
	for i, w := range wantSummaries {
		if got[i].Summary != w {
			t.Fatalf("entry %d: summary %q want %q", i, got[i].Summary, w)
		}
	}
	if got[0].Kind != "audit" || got[0].ActorKind != "harbormaster" || got[0].ActorName != "Boss" {
		t.Fatalf("revoke entry: %+v", got[0])
	}
	if got[1].Kind != "refund" || got[1].Detail != "Returned to the original card" {
		t.Fatalf("refund entry: %+v", got[1])
	}
	if got[2].Kind != "payment" || got[2].ActorKind != "applicant" {
		t.Fatalf("card payment entry: %+v", got[2])
	}
	if got[3].ActorKind != "harbormaster" || got[3].Detail != "Reference #555" {
		t.Fatalf("check payment entry: %+v", got[3])
	}
	if got[4].Kind != "email" || got[4].ActorKind != "system" || got[4].Detail != "Sent to jane@x" {
		t.Fatalf("email entry (holder view carries no telemetry): %+v", got[4])
	}
	if got[5].Kind != "status" || got[6].Kind != "status" {
		t.Fatalf("status entries: %+v %+v", got[5], got[6])
	}
}

// Delivery telemetry is for the harbormaster only, exactly as on the workspace.
func TestComposeActivityTelemetryIsAdminOnly(t *testing.T) {
	d := ts(2)
	rec := EmailRecordDTO{Kind: "invoice", Subject: "Invoice 2026-0001", RecipientEmail: "jane@x", CreatedAt: ts(1), DeliveredAt: &d, OpenCount: 2, ClickCount: 1}
	holder := composeActivity(nil, nil, nil, []EmailRecordDTO{rec}, false)
	admin := composeActivity(nil, nil, nil, []EmailRecordDTO{rec}, true)
	if holder[0].Detail != "Sent to jane@x" {
		t.Fatalf("holder detail: %q", holder[0].Detail)
	}
	if admin[0].Detail != "Sent to jane@x · Delivered · Opened ×2 · Link clicked" {
		t.Fatalf("admin detail: %q", admin[0].Detail)
	}
	b := ts(3)
	bounced := composeActivity(nil, nil, nil, []EmailRecordDTO{{Subject: "x", RecipientEmail: "jane@x", CreatedAt: ts(1), BouncedAt: &b}}, true)
	if bounced[0].Detail != "Sent to jane@x · Bounced" {
		t.Fatalf("bounced detail: %q", bounced[0].Detail)
	}
}

// A card refund is recorded twice in the database (payment_refunds + the payment row) and
// must show ONCE; an in-flight refund shows as in progress; a failed one is not shown; a
// succeeded component on a payment that is not yet refunded is a partial.
func TestComposeActivityRefundRows(t *testing.T) {
	pid := uuid.New()
	refundedPayment := activityPayment{ID: pid, AmountCents: 5000, Method: "card", Status: "refunded", At: ts(1), RefundedAt: ts(4)}
	refunds := []activityRefund{
		{PaymentID: pid, AmountCents: 5000, Status: "succeeded", Source: "admin", At: ts(4)},
		{PaymentID: pid, AmountCents: 5000, Status: "failed", Source: "admin", At: ts(2)},
	}
	got := composeActivity(nil, []activityPayment{refundedPayment}, refunds, nil, false)
	if len(got) != 2 || got[0].Summary != "Refunded $50.00" || got[1].Summary != "Paid $50.00 by card" {
		t.Fatalf("refunded payment must list one refund and one payment: %+v", got)
	}

	live := activityPayment{ID: pid, AmountCents: 5000, Method: "card", Status: "succeeded", At: ts(1)}
	inflight := composeActivity(nil, []activityPayment{live}, []activityRefund{{PaymentID: pid, AmountCents: 5000, Status: "pending", Source: "dashboard", At: ts(2)}}, nil, false)
	if len(inflight) != 2 || inflight[0].Summary != "Refund of $50.00 in progress" || inflight[0].ActorKind != "system" || inflight[0].Detail != "Issued from the Stripe dashboard" {
		t.Fatalf("in-flight refund: %+v", inflight)
	}
	partial := composeActivity(nil, []activityPayment{live}, []activityRefund{{PaymentID: pid, AmountCents: 1000, Status: "succeeded", Source: "dashboard", At: ts(2)}}, nil, false)
	if len(partial) != 2 || partial[0].Summary != "Partial refund of $10.00" {
		t.Fatalf("partial refund: %+v", partial)
	}
}

// An offline refund has no payment_refunds row at all: the entry comes from the payment.
func TestComposeActivityOfflineRefundComesFromThePayment(t *testing.T) {
	p := activityPayment{ID: uuid.New(), AmountCents: 1000, Method: "cash", Status: "refunded", At: ts(1), RefundedAt: ts(2), RefundedByName: "Boss"}
	got := composeActivity(nil, []activityPayment{p}, nil, nil, false)
	if len(got) != 2 || got[0].Summary != "Refunded $10.00" || got[0].ActorKind != "harbormaster" || got[0].ActorName != "Boss" || got[0].Detail != "Recorded by the harbormaster's office" {
		t.Fatalf("offline refund: %+v", got)
	}
}

// An unknown status still reads as words, never as a database token.
func TestStatusSentenceFallsBackToWords(t *testing.T) {
	if got := statusSentence("some_new_state"); got != "Some new state" {
		t.Fatalf("got %q", got)
	}
}
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd backend && go test ./internal/applications -run 'TestComposeActivity|TestStatusSentence'`
Expected: FAIL to compile — `composeActivity`, `activityPayment`, `activityRefund`, `statusSentence` undefined.

- [ ] **Step 3: Write `activity.go`**

```go
package applications

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// ActivityEntry is one line of a permit record's history: a status change, an audit action
// (revoke/renew/number), a payment, a refund, or an email. Composed at read time from the
// tables that already record these — nothing is written, and there is no new source of truth.
type ActivityEntry struct {
	Kind      string    // status | audit | payment | refund | email
	At        time.Time // UTC
	ActorKind string    // applicant | harbormaster | system
	ActorName string    // display name or email; "" for the system
	Summary   string    // one plain sentence
	Detail    string    // a second line, or ""
}

// activityPayment / activityRefund are the composer's inputs, decoupled from the generated
// row types so the composition is a pure function a unit test can drive.
type activityPayment struct {
	ID             uuid.UUID
	AmountCents    int
	Method         string // card | cash | check | other
	Status         string // succeeded | refunded
	Reference      string
	At             time.Time // succeeded_at, falling back to created_at
	RecordedByName string    // the admin who recorded an offline payment ("" for card)
	RefundedAt     time.Time // zero unless Status == refunded
	RefundedByName string
}

type activityRefund struct {
	PaymentID       uuid.UUID
	AmountCents     int
	Status          string // pending | requires_action | succeeded | failed | canceled
	Source          string // admin | dashboard
	At              time.Time
	RequestedByName string
}

// ListPermitActivity reads everything that happened to a permit record and composes it,
// newest first. includeDelivery adds email delivery telemetry to the email entries and is
// true only for an admin viewer — opens and clicks are the harbormaster's evidence, not the
// holder's. permitID/applicationID match the record's charges and emails exactly like
// ListChargesForPermitRecord (the application phase passes permitID=nil).
func (s *Service) ListPermitActivity(ctx context.Context, tenantID uuid.UUID, permitID, applicationID *uuid.UUID, includeDelivery bool) ([]ActivityEntry, error) {
	if permitID == nil && applicationID == nil {
		return []ActivityEntry{}, nil
	}
	var events []ApplicationEventDTO
	var payments []activityPayment
	var refunds []activityRefund
	var emails []EmailRecordDTO
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if applicationID != nil {
			evs, e := q.ListApplicationEvents(ctx, *applicationID)
			if e != nil {
				return e
			}
			for _, ev := range evs {
				events = append(events, ApplicationEventDTO{
					FromStatus: ev.FromStatus, ToStatus: ev.ToStatus, ActorKind: ev.ActorKind,
					ActorName: actorName(ev.ActorName, ev.ActorEmail), Note: ev.Note, CreatedAt: ev.CreatedAt.Time,
				})
			}
		}
		prs, e := q.ListPaymentsForPermitRecord(ctx, gen.ListPaymentsForPermitRecordParams{PermitID: pgUUID(permitID), ApplicationID: pgUUID(applicationID)})
		if e != nil {
			return e
		}
		for _, r := range prs {
			p := activityPayment{
				ID: r.ID, AmountCents: int(r.AmountCents), Method: r.Method, Status: r.Status,
				Reference: r.Reference, At: r.CreatedAt.Time,
				RecordedByName: strOr(r.RecordedByName), RefundedByName: strOr(r.RefundedByName),
			}
			if r.SucceededAt.Valid {
				p.At = r.SucceededAt.Time
			}
			if r.RefundedAt.Valid {
				p.RefundedAt = r.RefundedAt.Time
			}
			payments = append(payments, p)
		}
		rrs, e := q.ListRefundsForPermitRecord(ctx, gen.ListRefundsForPermitRecordParams{PermitID: pgUUID(permitID), ApplicationID: pgUUID(applicationID)})
		if e != nil {
			return e
		}
		for _, r := range rrs {
			at := r.CreatedAt.Time
			if r.Status == "succeeded" && r.UpdatedAt.Valid {
				at = r.UpdatedAt.Time
			}
			refunds = append(refunds, activityRefund{
				PaymentID: r.PaymentID, AmountCents: int(r.AmountCents), Status: r.Status, Source: r.Source,
				At: at, RequestedByName: strOr(r.RequestedByName),
			})
		}
		ems, e := q.ListEmailMessagesForRecord(ctx, gen.ListEmailMessagesForRecordParams{PermitID: pgUUID(permitID), ApplicationID: pgUUID(applicationID)})
		if e != nil {
			return e
		}
		for _, m := range ems {
			emails = append(emails, EmailRecordDTO{
				Kind: m.Kind, Subject: m.Subject, RecipientEmail: m.RecipientEmail, CreatedAt: m.CreatedAt.Time,
				DeliveredAt: tsPtr(m.DeliveredAt), OpenCount: int(m.OpenCount), ClickCount: int(m.ClickCount), BouncedAt: tsPtr(m.BouncedAt),
			})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return composeActivity(events, payments, refunds, emails, includeDelivery), nil
}

// composeActivity turns the four sources into one list, newest first. Pure.
//
// Refunds have two records in the database and must show once: the payment row's
// status='refunded' is the authority for "the money went back", so a succeeded
// payment_refunds row on an already-refunded payment is skipped. An in-flight row reads
// "in progress", a succeeded row on a NOT-yet-refunded payment is a partial, and failed/
// canceled rows are omitted (they never moved money; the harbormaster sees them in the
// console). An offline refund has no payment_refunds row at all and comes from the
// payment row alone.
func composeActivity(events []ApplicationEventDTO, payments []activityPayment, refunds []activityRefund, emails []EmailRecordDTO, includeDelivery bool) []ActivityEntry {
	out := make([]ActivityEntry, 0, len(events)+2*len(payments)+len(refunds)+len(emails))
	for _, ev := range events {
		kind := "status"
		switch ev.ToStatus {
		case eventPermitRevoked, eventPermitRenewed, eventPermitNumberAssigned:
			kind = "audit"
		}
		out = append(out, ActivityEntry{
			Kind: kind, At: ev.CreatedAt.UTC(), ActorKind: readerActorKind(ev.ActorKind), ActorName: eventActorName(ev),
			Summary: statusSentence(ev.ToStatus), Detail: eventDetail(ev),
		})
	}
	refundedPayments := map[uuid.UUID]bool{}
	for _, p := range payments {
		amount := money(p.AmountCents)
		if p.Method == "card" {
			out = append(out, ActivityEntry{Kind: "payment", At: p.At.UTC(), ActorKind: "applicant", Summary: "Paid " + amount + " by card"})
		} else {
			detail := ""
			if p.Reference != "" {
				detail = "Reference " + p.Reference
			}
			out = append(out, ActivityEntry{
				Kind: "payment", At: p.At.UTC(), ActorKind: "harbormaster", ActorName: p.RecordedByName,
				Summary: "Harbormaster recorded a " + amount + " " + p.Method + " payment", Detail: detail,
			})
		}
		if p.Status == "refunded" {
			refundedPayments[p.ID] = true
			actorKind, actorName := "system", ""
			if p.RefundedByName != "" {
				actorKind, actorName = "harbormaster", p.RefundedByName
			}
			at := p.RefundedAt
			if at.IsZero() {
				at = p.At
			}
			out = append(out, ActivityEntry{
				Kind: "refund", At: at.UTC(), ActorKind: actorKind, ActorName: actorName,
				Summary: "Refunded " + amount, Detail: refundReturnDetail(p.Method),
			})
		}
	}
	for _, r := range refunds {
		amount := money(r.AmountCents)
		var summary string
		switch r.Status {
		case "pending", "requires_action":
			summary = "Refund of " + amount + " in progress"
		case "succeeded":
			if refundedPayments[r.PaymentID] {
				continue // the payment row already says so
			}
			summary = "Partial refund of " + amount
		default:
			continue // failed / canceled: nothing moved
		}
		actorKind, actorName, detail := "harbormaster", r.RequestedByName, ""
		if r.Source == "dashboard" {
			actorKind, actorName, detail = "system", "", "Issued from the Stripe dashboard"
		}
		out = append(out, ActivityEntry{Kind: "refund", At: r.At.UTC(), ActorKind: actorKind, ActorName: actorName, Summary: summary, Detail: detail})
	}
	for _, m := range emails {
		out = append(out, ActivityEntry{
			Kind: "email", At: m.CreatedAt.UTC(), ActorKind: "system",
			Summary: m.Subject, Detail: emailDetail(m, includeDelivery),
		})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At.After(out[j].At) })
	return out
}

// statusSentences are the reader's words for each status and audit action.
var statusSentences = map[string]string{
	StatusSubmitted:           "Application submitted",
	StatusUnderReview:         "Application under review",
	StatusAwaitingApplicant:   "The harbormaster requested more information",
	StatusProposed:            "The harbormaster proposed a location",
	StatusApproved:            "Application approved",
	StatusGranted:             "Permit granted",
	StatusRejected:            "Application not approved",
	StatusWithdrawn:           "Application withdrawn",
	StatusWaitlisted:          "Added to the waitlist",
	StatusOffered:             "A spot was offered",
	eventPermitRevoked:        "Permit revoked",
	eventPermitRenewed:        "Permit renewed",
	eventPermitNumberAssigned: "Permit number assigned",
}

// statusSentence returns the sentence for a status or audit action; an unknown token is
// turned into words ("some_new_state" → "Some new state") so a resident never reads a
// database value.
func statusSentence(toStatus string) string {
	if s, ok := statusSentences[toStatus]; ok {
		return s
	}
	words := strings.ReplaceAll(strings.TrimSpace(toStatus), "_", " ")
	if words == "" {
		return ""
	}
	return strings.ToUpper(words[:1]) + words[1:]
}

// readerActorKind maps the events table's actor_kind to the record's vocabulary.
func readerActorKind(actorKind string) string {
	switch actorKind {
	case "admin":
		return "harbormaster"
	case "applicant":
		return "applicant"
	default:
		return "system"
	}
}

// eventActorName blanks the placeholder "system" name so the entry does not read
// "system · system".
func eventActorName(ev ApplicationEventDTO) string {
	if ev.ActorName == "system" {
		return ""
	}
	return ev.ActorName
}

// eventDetail keeps a note unless it only repeats the summary (the revoke path writes
// "permit revoked", which the summary already says).
func eventDetail(ev ApplicationEventDTO) string {
	note := strings.TrimSpace(ev.Note)
	if strings.EqualFold(note, statusSentence(ev.ToStatus)) {
		return ""
	}
	return note
}

// refundReturnDetail says where a refund goes for each payment method.
func refundReturnDetail(method string) string {
	if method == "card" {
		return "Returned to the original card"
	}
	return "Recorded by the harbormaster's office"
}

// emailDetail is "Sent to <address>", plus delivery telemetry for an admin viewer only.
func emailDetail(m EmailRecordDTO, includeDelivery bool) string {
	parts := []string{"Sent to " + m.RecipientEmail}
	if !includeDelivery {
		return parts[0]
	}
	if m.BouncedAt != nil {
		return parts[0] + " · Bounced"
	}
	if m.DeliveredAt != nil {
		parts = append(parts, "Delivered")
	}
	if m.OpenCount > 1 {
		parts = append(parts, fmt.Sprintf("Opened ×%d", m.OpenCount))
	} else if m.OpenCount == 1 {
		parts = append(parts, "Opened")
	}
	if m.ClickCount > 0 {
		parts = append(parts, "Link clicked")
	}
	return strings.Join(parts, " · ")
}

func strOr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
```

Before running: confirm the status constants exist with these names (`grep -n "Status[A-Z][A-Za-z]* *=" backend/internal/applications/statemachine.go`). If `StatusAwaitingApplicant` or another is named differently, use the real constant. `money(cents int) string` ALREADY exists in `backend/internal/applications/permits.go` and renders `$720.00` the same way — the listing above reuses it and defines no copy. Confirm `strOr` does not already exist (`grep -n "func strOr" backend/internal/applications/*.go`); if it does, delete the copy here.

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/applications -run 'TestComposeActivity|TestStatusSentence'`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/applications/activity.go backend/internal/applications/activity_test.go
git commit -m "feat(applications): compose a permit record's activity from what is already recorded

Status changes, audit actions, payments, refunds and emails in one list,
newest first, in the reader's words. Pure composition over existing tables;
nothing is written. Delivery telemetry stays admin-only.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 5: Contract + handler (`PermitView.activity`)

**Files:**
- Modify: `openapi/openapi.yaml` (PermitView ~line 2416; add `ActivityEntry` after `PermitInsurance`)
- Modify: `backend/internal/api/application_handlers.go` (`GetPermitView`, `permitRecordToAPI`)
- Test: `backend/internal/api/permit_activity_e2e_test.go` (new)

- [ ] **Step 1: Write the failing e2e test**

Create `backend/internal/api/permit_activity_e2e_test.go`:

```go
package api_test

import (
	"context"
	"strings"
	"testing"
)

// TestPermitActivityE2E walks a priced permit from apply → grant → offline payment → offline
// refund and reads the record's activity each step: the entries appear newest first with the
// reader's sentences, the holder sees no delivery telemetry while the admin does, and the
// offline refund emails the holder exactly once (kind "refund", recorded for the record).
func TestPermitActivityE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy rack", "priceCents", 4000, "glCodeId", glCodeID(t, admin, "7300-DINGHY"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)
	if pt.ID == "" || len(pt.Fields) != 1 {
		t.Fatalf("create type: %+v", pt)
	}

	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", "activity@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, holder)
	var app struct{ Id string }
	decode(t, holder.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
	if app.Id == "" {
		t.Fatalf("apply: empty id")
	}

	type entry struct {
		Kind      string `json:"kind"`
		At        string `json:"at"`
		ActorKind string `json:"actorKind"`
		ActorName string `json:"actorName"`
		Summary   string `json:"summary"`
		Detail    string `json:"detail"`
	}
	type view struct {
		Activity []entry `json:"activity"`
		Charges  []struct {
			InvoiceId *string `json:"invoiceId"`
		} `json:"charges"`
	}
	read := func(c *client, key string) view {
		t.Helper()
		r := c.get("/api/v1/permits/view/" + key)
		if r.StatusCode != 200 {
			t.Fatalf("view %s: %d", key, r.StatusCode)
		}
		var v view
		decode(t, r, &v)
		return v
	}
	summaries := func(v view) []string {
		out := make([]string, 0, len(v.Activity))
		for _, a := range v.Activity {
			out = append(out, a.Summary)
		}
		return out
	}
	newestFirst := func(v view) bool {
		for i := 1; i < len(v.Activity); i++ {
			if v.Activity[i].At > v.Activity[i-1].At {
				return false
			}
		}
		return true
	}

	// --- application phase: one status entry + the "application received" email ---
	v := read(holder, app.Id)
	got := summaries(v)
	if len(got) < 2 || got[len(got)-1] != "Application submitted" {
		t.Fatalf("application-phase activity: %v", got)
	}
	if !newestFirst(v) {
		t.Fatalf("activity must be newest first: %+v", v.Activity)
	}
	for _, a := range v.Activity {
		if a.Kind == "email" && strings.Contains(a.Detail, "Delivered") {
			t.Fatalf("holder must not see delivery telemetry: %+v", a)
		}
	}

	// --- grant → "Permit granted" + the granted and invoice emails ---
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "ACT-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}
	v = read(holder, "ACT-1")
	got = summaries(v)
	if !contains(got, "Permit granted") {
		t.Fatalf("after grant: %v", got)
	}
	if len(v.Charges) != 1 || v.Charges[0].InvoiceId == nil {
		t.Fatalf("grant should raise one invoiced charge: %+v", v.Charges)
	}
	invoiceID := *v.Charges[0].InvoiceId

	// --- offline payment → a payment entry attributed to the harbormaster ---
	if r := admin.post("/api/v1/admin/invoices/"+invoiceID+"/record-payment", obj("method", "check", "reference", "#777")); r.StatusCode != 204 {
		t.Fatalf("record-payment: %d", r.StatusCode)
	}
	v = read(holder, "ACT-1")
	if v.Activity[0].Kind != "payment" || v.Activity[0].Summary != "Harbormaster recorded a $40.00 check payment" || v.Activity[0].ActorKind != "harbormaster" || v.Activity[0].Detail != "Reference #777" {
		t.Fatalf("payment entry: %+v", v.Activity[0])
	}

	// --- offline refund → a refund entry AND one refund email, recorded for the record ---
	var paymentID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM payments WHERE holder_user_id=(SELECT id FROM users WHERE email='activity@x.test') AND status='succeeded'`).Scan(&paymentID); err != nil {
		t.Fatalf("payment id: %v", err)
	}
	if r := admin.post("/api/v1/admin/payments/"+paymentID+"/refund", nil); r.StatusCode != 204 {
		t.Fatalf("refund: %d", r.StatusCode)
	}
	v = read(holder, "ACT-1")
	got = summaries(v)
	if len(got) < 2 {
		t.Fatalf("after refund: %v", got)
	}
	// The email is sent after the refund commits, so it is the newest entry; the refund
	// entry itself comes right after it.
	if v.Activity[0].Kind != "email" || !strings.HasPrefix(v.Activity[0].Summary, "Refund of $40.00") {
		t.Fatalf("newest entry should be the refund email: %+v", v.Activity[0])
	}
	if v.Activity[1].Kind != "refund" || v.Activity[1].Summary != "Refunded $40.00" || v.Activity[1].ActorKind != "harbormaster" || v.Activity[1].Detail != "Recorded by the harbormaster's office" {
		t.Fatalf("refund entry: %+v", v.Activity[1])
	}
	if n := refundEmails(t, e); n != 1 {
		t.Fatalf("offline refund must email the holder once, got %d", n)
	}
	// A second refund request is refused (409) and sends nothing more.
	if r := admin.post("/api/v1/admin/payments/"+paymentID+"/refund", nil); r.StatusCode != 409 {
		t.Fatalf("second refund: want 409, got %d", r.StatusCode)
	}
	if n := refundEmails(t, e); n != 1 {
		t.Fatalf("a refused refund must not email, got %d", n)
	}

	// --- the admin sees delivery telemetry on email entries; the holder does not ---
	av := read(admin, "ACT-1")
	sawTelemetry := false
	for _, a := range av.Activity {
		if a.Kind == "email" && strings.HasPrefix(a.Detail, "Sent to activity@x.test") {
			sawTelemetry = true
		}
	}
	if !sawTelemetry {
		t.Fatalf("admin view should carry email entries with the recipient: %+v", av.Activity)
	}
	// No webhook ran in this test, so "Delivered" is not expected; the gating is proven by
	// the holder assertion above plus the pure composer test.

	// A stranger still gets 404 (the no-leak rule is unchanged).
	stranger := e.client(t, ptown)
	stranger.ensureCSRF()
	if r := stranger.post("/api/v1/auth/register", obj("email", "nosy@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register stranger: %d", r.StatusCode)
	}
	if r := stranger.get("/api/v1/permits/view/ACT-1"); r.StatusCode != 404 {
		t.Fatalf("stranger view: want 404, got %d", r.StatusCode)
	}
}
```

`contains(xs []string, s string) bool` already exists in `backend/internal/api/map_e2e_test.go`; the test uses it and defines nothing.

Before running: confirm the helper names used here exist in the api test package (`grep -n "func glCodeID\|func completeProfile\|func obj\|func decode\|type client struct\|func contains" backend/internal/api/*_test.go`). `refundEmails` is the helper from Task 3.

- [ ] **Step 2: Run it to verify it fails**

Run: `cd backend && HARBOR_TEST_DATABASE_URL=postgres://arelenglish@localhost:5433/postgres?sslmode=disable go test ./internal/api -run TestPermitActivityE2E -timeout 300s`
Expected: FAIL — `activity` is absent from the response, so `v.Activity` is empty and the first `len(got) < 2` check fails.

- [ ] **Step 3: Add the schema**

In `openapi/openapi.yaml`, inside `PermitView.properties` add (after `outstanding`):

```yaml
        activity:
          type: array
          description: "Everything that happened to this record — status changes, audit actions, payments, refunds and emails — newest first. Composed at read time from tables that already record these; nothing is written."
          items: { $ref: "#/components/schemas/ActivityEntry" }
```

After the `PermitInsurance` schema add:

```yaml
    ActivityEntry:
      type: object
      required: [kind, at, actorKind, actorName, summary, detail]
      description: "One line of a permit record's history."
      properties:
        kind: { type: string, enum: [status, audit, payment, refund, email] }
        at: { type: string, format: date-time, description: "RFC3339, UTC" }
        actorKind: { type: string, enum: [applicant, harbormaster, system], description: "who did it, in the reader's words (the events table says admin; the record says harbormaster)" }
        actorName: { type: string, description: "display name or email; empty for the system" }
        summary: { type: string, description: "one plain sentence, e.g. 'Permit granted', 'Paid $720.00 by card', 'Refunded $720.00'" }
        detail: { type: string, description: "a second line or empty; email delivery telemetry (delivered/opened/clicked/bounced) appears here for an admin viewer only" }
```

- [ ] **Step 4: Regenerate**

Run: `PATH="$(go env GOPATH)/bin:$PATH" make generate`
Expected: `backend/internal/api/gen.go` gains `ActivityEntry` (+ `ActivityEntryKind`/`ActivityEntryActorKind` enums) and `PermitView.Activity *[]ActivityEntry`; `packages/core/src/generated/schema.ts` gains the same. `go build ./...` in `backend` fails ONLY because `permitRecordToAPI` is unchanged — that is expected until the next step.

- [ ] **Step 5: Compose in the handler**

In `backend/internal/api/application_handlers.go`, `GetPermitView`: the handler holds the applications service as **`s.apps`** and today inlines `id.IsAdminHere()` in the `GetPermitRecord` call. Hoist it once so both reads agree on who the viewer is:

```go
	isAdmin := id.IsAdminHere()
	rec, err := s.apps.GetPermitRecord(ctx, t.ID, id.MembershipID, isAdmin, req.Key) // the existing call, now passing isAdmin
```

(keep the existing arguments exactly; only replace the inlined `id.IsAdminHere()` with `isAdmin`), then after the `ListForPermitRecord` call and before the return:

```go
	activity, err := s.apps.ListPermitActivity(ctx, t.ID, rec.PermitID, rec.ApplicationID, isAdmin)
	if err != nil {
		return nil, err
	}
	return GetPermitView200JSONResponse(permitRecordToAPI(rec, charges, balance, activity)), nil
```

Change the mapper signature to `permitRecordToAPI(rec applications.PermitRecord, charges []billing.Charge, balance int, activity []applications.ActivityEntry) PermitView` and, just before `return out`, add:

```go
	entries := make([]ActivityEntry, 0, len(activity))
	for _, a := range activity {
		entries = append(entries, ActivityEntry{
			Kind: ActivityEntryKind(a.Kind), At: a.At, ActorKind: ActivityEntryActorKind(a.ActorKind),
			ActorName: a.ActorName, Summary: a.Summary, Detail: a.Detail,
		})
	}
	out.Activity = &entries
```

Check the generated type of `ActivityEntry.At` (`grep -n "type ActivityEntry struct" -A 8 backend/internal/api/gen.go`): with `format: date-time` it is `time.Time`, so the assignment above is direct. Fix every other caller of `permitRecordToAPI` (`grep -rn "permitRecordToAPI(" backend/internal/api`) by passing `nil` where no activity is composed.

- [ ] **Step 6: Build and run the e2e**

Run: `cd backend && go build ./... && HARBOR_TEST_DATABASE_URL=postgres://arelenglish@localhost:5433/postgres?sslmode=disable go test ./internal/api -run 'TestPermitActivityE2E|TestPermitViewE2E' -timeout 600s`
Expected: PASS for both.

- [ ] **Step 7: Commit**

```bash
git add openapi/openapi.yaml backend/internal/api/gen.go packages/core/src/generated/schema.ts backend/internal/api/application_handlers.go backend/internal/api/permit_activity_e2e_test.go
git commit -m "feat(api): PermitView carries the record's activity

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 6: The Activity section on the permit page (web)

**Files:**
- Modify: `web/src/pages/PermitShow.tsx`
- Modify: `web/src/pages/PermitShow.test.tsx`

- [ ] **Step 1: Write the failing tests**

Append to the `describe("PermitShow", …)` block in `web/src/pages/PermitShow.test.tsx`:

```ts
  it("lists the record's activity newest first, one sentence per entry", async () => {
    mountKey("ACT-1", {
      ...grantedView,
      permitNumber: "ACT-1",
      activity: [
        { kind: "refund", at: "2026-09-07T10:00:00Z", actorKind: "harbormaster", actorName: "Boss Admin", summary: "Refunded $720.00", detail: "Returned to the original card" },
        { kind: "payment", at: "2026-09-05T10:00:00Z", actorKind: "applicant", actorName: "", summary: "Paid $720.00 by card", detail: "" },
        { kind: "email", at: "2026-09-03T10:00:01Z", actorKind: "system", actorName: "", summary: "Mooring permit application update", detail: "Sent to jane@x.test" },
        { kind: "status", at: "2026-09-03T10:00:00Z", actorKind: "harbormaster", actorName: "Boss Admin", summary: "Permit granted", detail: "" },
        { kind: "status", at: "2026-09-01T10:00:00Z", actorKind: "applicant", actorName: "Jane Boater", summary: "Application submitted", detail: "" },
      ],
    });
    expect(await screen.findByText("#ACT-1")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Activity" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("Refunded $720.00");
    expect(items[0]).toHaveTextContent("Returned to the original card");
    expect(items[0]).toHaveTextContent("Boss Admin");
    expect(items[1]).toHaveTextContent("Paid $720.00 by card");
    expect(items[1]).toHaveTextContent("You"); // the applicant, viewing their own record
    expect(items[2]).toHaveTextContent("Sent to jane@x.test");
    expect(items[4]).toHaveTextContent("Application submitted");
    expect(items[4]).toHaveTextContent("Jane Boater");
  });

  it("says so when there is no activity yet", async () => {
    mountKey("QUIET-1", { ...grantedView, permitNumber: "QUIET-1", activity: [] });
    expect(await screen.findByText("#QUIET-1")).toBeInTheDocument();
    expect(screen.getByText("No activity yet.")).toBeInTheDocument();
  });
```

Add `within` to the import from `../test/renderWithProviders` if it re-exports it (check `web/src/test/renderWithProviders.tsx`); otherwise `import { within } from "@testing-library/react";`.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter web test -- PermitShow`
Expected: the two new cases FAIL (`Unable to find an accessible element with the role "list" and name "Activity"` / `Unable to find "No activity yet."`); the existing cases still pass.

- [ ] **Step 3: Add the section**

In `web/src/pages/PermitShow.tsx`:

1. Add the type alias beside the others:
   ```ts
   type ActivityEntry = components["schemas"]["ActivityEntry"];
   ```
2. Add the kind colours beside `BALANCE_COLOR`:
   ```ts
   // One dot colour per kind of entry (full class names so Tailwind keeps them).
   const ACTIVITY_DOT: Record<ActivityEntry["kind"], string> = {
     status: "bg-sky-500",
     audit: "bg-amber-500",
     payment: "bg-emerald-500",
     refund: "bg-rose-500",
     email: "bg-slate-400",
   };
   ```
3. After the `const locPoint = …` line, add `const activity = view.activity ?? [];`.
4. Immediately after the closing `</section>` of the charges section (the last section before `</PageShell>`), add:

```tsx
      {/* Activity — everything that happened to this record, newest first. Composed on the
          server from the tables that already record it; the page only renders sentences. */}
      <section className="rounded-xl border bg-white p-5 mt-6">
        <h2 id="activity-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-400 mb-3">
          Activity
        </h2>
        {activity.length === 0 ? (
          <p className="text-sm text-slate-400">No activity yet.</p>
        ) : (
          <ol aria-labelledby="activity-heading" className="space-y-3">
            {activity.map((a, i) => (
              <li key={i} className="flex gap-3">
                <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${ACTIVITY_DOT[a.kind] ?? "bg-slate-300"}`} aria-hidden />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-800">{a.summary}</div>
                  {a.detail && <div className="text-xs text-slate-500 break-words">{a.detail}</div>}
                  <div className="text-xs text-slate-400">
                    {actorLabel(a, me?.email, view.holderEmail)} · {new Date(a.at).toLocaleString()}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
```

5. Add the helper at the bottom of the file, beside `Row`:

```tsx
// actorLabel names who did a thing, from the reader's side: the holder reading their own
// record sees "You" for their own actions; anyone else sees the name; the system is
// "System"; the harbormaster is named when known, else just "Harbormaster".
function actorLabel(a: ActivityEntry, viewerEmail?: string, holderEmail?: string | null): string {
  if (a.actorKind === "applicant") {
    if (viewerEmail && holderEmail && viewerEmail === holderEmail) return "You";
    return a.actorName || "Applicant";
  }
  if (a.actorKind === "harbormaster") return a.actorName ? `Harbormaster · ${a.actorName}` : "Harbormaster";
  return "System";
}
```

Confirm `me` from `useAuth()` exposes `email` (`grep -n "email" web/src/auth/AuthProvider.tsx | head`); the test's default `Me` has `email: "admin@provincetown.example"`, and the fixture holder is `jane@x.test`, so "You" will NOT show for the default viewer — adjust the test: change the `items[1]` expectation to `expect(items[1]).toHaveTextContent("Applicant")`, and add a second render in the same test with `server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, email: "jane@x.test", role: "user" })))` asserting "You". (`defaultMe` is exported from `../test/server`.)

- [ ] **Step 4: Run the web tests and build**

Run: `pnpm --filter web test -- PermitShow && pnpm --filter web build`
Expected: PASS; build green with no unused-import errors.

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/PermitShow.tsx web/src/pages/PermitShow.test.tsx
git commit -m "feat(web): show a permit record's activity, newest first

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 7: Docs (same change, convention #12) + full gate

**Files:**
- Modify: `CLAUDE.md`
- Modify: `docs/prod-launch-checklist.md`

- [ ] **Step 1: CLAUDE.md**

Make these four edits. Keep each to the point; the reasoning that matters is why the trigger is the ledger flip and why refunds must show once.

1. In **"Online invoice payment"**, after the paragraph that begins "**The admin refund action is whole-payment, full-amount.**", add:

   > **A full refund emails the holder, once.** `finance.Service` reports the guarded
   > `succeeded → refunded` flip (`applyRefundTx` returns whether THIS call made it) to an
   > injected notifier (`SetRefundNotifier`, wired in `main.go` to
   > `applications.Service.SendRefundEmail`) AFTER the transaction commits. The flip is the
   > only trigger: a pending, `requires_action`, failed, canceled or partial refund sends
   > nothing, a re-delivered webhook updates 0 rows and sends nothing, and a ledger that was
   > restored and then refunded again sends again, correctly. Offline refunds email too. The
   > link host is the tenant's primary domain (`GetTenantPrimaryHost`), not the request — a
   > dashboard refund arrives through the webhook with no tenant host; no domain ⇒ no button.
   > Kind `refund`, tracked. Copy in `refund_email.go` (`refundEmailBody`, pure).

2. In **"Permit show page"**, after the sentence about the correspondence thread, add:

   > The page also renders an **Activity** section: `PermitView.activity` is a read-only
   > composition of `permit_application_events` (status + audit), `payments` (`succeeded`/
   > `refunded` only), `payment_refunds` and `email_messages`, newest first, one plain sentence
   > each (`applications.ListPermitActivity` → the pure `composeActivity` in `activity.go`,
   > queries `ListPaymentsForPermitRecord`/`ListRefundsForPermitRecord`/
   > `ListEmailMessagesForRecord`, matched by permit id OR application id like the charges).
   > Nothing is written. **A card refund is recorded twice and must show once:** the payment
   > row's `status='refunded'` is the authority, so a `succeeded` `payment_refunds` row on an
   > already-refunded payment is skipped; an in-flight row reads "in progress", a succeeded
   > component on a not-yet-refunded payment is a partial, failed/canceled rows are omitted.
   > Actors are `applicant | harbormaster | system` (the events table says `admin`; a resident
   > reads "harbormaster"). **Email delivery telemetry and the harbormaster's transition notes
   > are admin-only here too** — the handler passes `isAdmin` as `forAdmin`; the holder sees an
   > email's subject and recipient, and a note only when an audit action wrote it in code (renewal term, assigned number).

3. In **"Email delivery tracking"**, in the `kind` list (`hm_message`/`info_requested`/…) add `invoice`/`refund` if `invoice` is not already listed, and after the `ListEmailMessagesForApplication`/`ListEmailEventsForApplication` mention (or the **HM read/UI** bullet) add one sentence: "`ListEmailMessagesForRecord` (by permit id OR application id) feeds the permit page's activity record."

4. In the **Roadmap → Billing** bullet that describes the per-method payment slice, add at its end: "The spec for that work is `docs/superpowers/specs/2026-09-28-payment-methods-and-activity-design.md`; its slice 4 (refund email + activity record) is **built** — see "Online invoice payment" and "Permit show page"."

- [ ] **Step 2: `docs/prod-launch-checklist.md`**

Insert a new section between **E2** and **F**:

```markdown
## E3. Spec slice 4 (refund email + activity record) — staging validation

Built 2026-09-28. Test mode on the sandbox account; card `4242 4242 4242 4242`.

- [ ] **Card refund emails the holder once.** Pay an invoice by card as a boater whose
      address is on `EMAIL_ALLOWLIST`, refund it from the console → ONE "Refund of $X —
      <town>" email arrives, names the invoice and every line, and says the money returns
      to the card in 5 to 10 business days. Refund again → 409 and no second email.
- [ ] **Dashboard refund emails too.** Refund a different card payment from the Stripe
      dashboard (sandbox) → the webhook lands, the ledger flips, ONE email arrives. Try a
      partial refund first: no email until the second partial completes coverage.
- [ ] **Offline refund emails.** Record a check payment on an invoice, refund it → the
      email says the office recorded the refund of the check payment; no card wording.
- [ ] **Activity on the permit page** (`/permits/{number}`) reads newest first: the refund
      email, "Refunded $X", "Paid $X by card" (or "Harbormaster recorded …"), the invoice and
      granted emails, "Permit granted", "Application submitted". Each line is a sentence; no
      database token (`status_granted`, `under_review`) appears.
- [ ] **Telemetry gating.** As the holder, email entries read "Sent to <address>" and nothing
      else. As an admin viewing the same permit, the same entries add "Delivered · Opened ·
      Link clicked" once Postmark's webhook has reported them.
- [ ] **A refund shows once.** After a card refund the record has ONE "Refunded" line, not a
      pair from `payments` + `payment_refunds`.
```

- [ ] **Step 3: Run the full gate**

Run, from the repo root:

```bash
cd backend && HARBOR_TEST_DATABASE_URL=postgres://arelenglish@localhost:5433/postgres?sslmode=disable go test ./... -timeout 1500s; cd ..
pnpm --filter web test
pnpm --filter web build
```

Expected: every package `ok` except the known `internal/ingest TestOverviewRenderE2E` (local GDAL); web suite green (existing count + 2); build green.

- [ ] **Step 4: Commit and push to staging**

```bash
git add CLAUDE.md docs/prod-launch-checklist.md
git commit -m "docs: refund email and the permit activity record

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
git push origin staging
```

Then verify the deploy on `https://provincetown.staging.harbormaster.boats` with a marker unique to this build (a granted permit's page must show the "Activity" heading; the old build has none) — `curl -s https://provincetown.staging.harbormaster.boats/api/v1/health` alone proves nothing, because the old build answers it identically.

---

## Out of scope (deliberately)

- A `processing` payment state, the `channel` column, ACH, per-method fees, saved cards (slices 1–3).
- Emailing on a FAILED refund (the boater was never told it was coming; the harbormaster sees it in the console).
- Showing pending/failed payment attempts on the record (they carry no user-facing state until slice 2).
- Rendering the activity record on the HM workspace (it already has History + Email activity; the spec targets the permit page).
