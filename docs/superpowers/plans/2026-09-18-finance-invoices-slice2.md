# Finance Slice 2 — Invoices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Invoices as a first-class entity: per-tenant numbered, auto-generated whenever lifecycle charges arise, emailed (tracked + branded) with a view link, a boater invoice page, and HM manual invoices / resend / void / invoice-level offline payment (the `payments` table's first use).

**Architecture:** The invoice domain extends **`internal/billing`** (the money ledger: charges = lines, invoices = grouping, payments = settlement) — `billing` stays dependency-light (db/gen only). Invoice **emails** stay in **`internal/applications`** (the only package with the tracked-mail chokepoint `sendRendered`); `applications` newly imports `billing` for the tx-scoped `CreateInvoiceTx` helper (no cycle: billing never imports applications). Migration 0063 adds `invoices` + `payments`, evolves `charges` (invoice/payment links, `manual`+`convenience_fee` kinds, `refunded` status — the full charges/payments data-model in one migration; slice 3 still needs its own small migration for `permit_applications.status += pending_payment`), and backfills existing owed charges into per-holder invoices.

**Tech Stack:** Go (chi, pgx, sqlc, oapi-codegen), PostgreSQL RLS, Postmark email tracking (existing), React+Vite+TS, Vitest+RTL+MSW.

**Spec:** `docs/superpowers/specs/2026-09-17-finance-stripe-design.md` — "Invoice lifecycle", "Data model" (invoices/payments/charges changes), delivery slice 2. Checkout-created invoices / pay-online buttons / refunds are slice 3; nothing here may depend on them.

**Conventions that bind every task** (CLAUDE.md): OpenAPI-first (`make generate`); sqlc only; RLS ENABLE+FORCE on tenant tables; tests in the same change; CLAUDE.md updated in the same change. Gate = `cd backend && go test ./... -timeout 600s` + `pnpm --filter web test` + `pnpm --filter web build`. Known pre-existing failure to ignore: `internal/ingest TestOverviewRenderE2E` (GDAL env issue, fails on clean master).

---

## Semantics locked by this plan

- **Invoice reference** = `"{issued_year}-{NNNN}"` (`billing.InvoiceReference(issuedAt, n)`, the `applicationReference` pattern). `invoice_number` is per-tenant monotonic MAX+1 in-tx; `UNIQUE(tenant_id, invoice_number)` is the race backstop. Display-only; the UUID routes.
- **Stored invoice status** (`open|paid|void|refunded`) is kept in sync by ONE pure function `invoiceStatusFor(lines)` applied via `syncInvoiceStatusTx` after every mutation that touches a line: `void` when every line is void (≥1 line); `paid` when no line is owed and ≥1 is paid; else `open`. (`refunded` is written only by slice 3.)
- **One lifecycle event → one invoice → one email.** Grant, renewal, waitlist-join each wrap their single charge in a fresh invoice inside the same tx, then post-commit send the invoice email (kind `invoice`, `Track:true`) IN ADDITION to the existing status email. A $0 event raises no charge → no invoice → no email.
- **Emails carry no line-item table** (the `email.Message` primitive is paragraphs + one button): lines render as `"description — $X.XX"` paragraphs, then `"Total due: $X.XX"`, then the pay-by-mail sentence; CTA button **"View invoice"** → `/invoices/{uuid}`. `email_messages` has no invoice FK — the row links via the charge's `application_id`/`permit_id` when present (documented limitation; fine for the audit trail).
- **Void** requires zero paid lines (→ 409); it voids the owed lines and the status sync flips the invoice.
- **Invoice-level record-payment** (cash/check/other): amount = Σ owed lines (≥1 required → else 409), inserts ONE `payments` row (`status='succeeded'`, `succeeded_at=now()`, `recorded_by`), stamps every owed line paid (+`payment_id`), invoice → `paid`. The existing **per-charge** record-payment is upgraded to also mint a single-charge `payments` row and sync the charge's invoice.
- **Authorization:** `GET /invoices/{id}` is holder-or-admin, anything else → **404** (the permit-show no-leak rule). Admin endpoints are tenant-admin (`adminTenant`).

## File structure

**New**
- `backend/migrations/0063_invoices_payments.{up,down}.sql`
- `backend/queries/invoices.sql` (invoice + payment queries; RLS via `WithTenantTx`)
- `backend/internal/billing/invoices.go` (DTOs, `InvoiceReference`, `invoiceStatusFor`, `CreateInvoiceTx`, `syncInvoiceStatusTx`, service methods)
- `backend/internal/billing/invoices_test.go` (pure-helper unit tests)
- `backend/internal/api/invoice_handlers.go`
- `backend/internal/api/invoices_e2e_test.go`
- `backend/internal/db/migrate_invoices_test.go`
- `web/src/pages/InvoiceShow.tsx` + `web/src/pages/InvoiceShow.test.tsx`

**Modified (main)**
- `backend/queries/charges.sql` (RecordChargePayment gains payment_id; new GetChargeForPayment; void queries RETURNING invoice_id)
- `backend/internal/billing/service.go` (RecordPayment upgrade)
- `backend/internal/applications/{service.go,renewal.go,waitlist.go,revoke.go,email.go}` (invoice wrap + email + void sync)
- `openapi/openapi.yaml`, `backend/internal/api/router.go`, `backend/sqlc.yaml`
- `web/src/pages/{MyApplications.tsx,AdminConsole.tsx}` (+ tests), `web/src/App.tsx`, `backend/internal/webui/embed.go`
- `CLAUDE.md`, `README.md`

---

### Task 0: Branch

- [ ] **Step 0.1:** From clean local `master`: `git checkout -b feat/finance-invoices`.

---

### Task 1: Migration 0063 — invoices + payments + charges evolution + backfill

**Files:** create the migration pair + `backend/internal/db/migrate_invoices_test.go`; append 0063 to `backend/sqlc.yaml` `schema:`.

- [ ] **Step 1.1: failing migration test.** Same shape as `migrate_gl_codes_test.go` (reuses `newMigrator` from `migrate_messages_test.go`; package `db_test`). Scenario: migrate to 62 → seed a tenant, identity+user, a permit type (CTE gl_codes pattern), and THREE charges for the user: two `owed` (should backfill into ONE invoice), one `paid` (must stay un-invoiced). Migrate to 63 → assert: `invoices` + `payments` exist with RLS forced; the two owed charges share one `invoice_id`; that invoice has `invoice_number = 1`, `status='open'`, `holder_user_id` = the user; the paid charge's `invoice_id` IS NULL; charges CHECK now accepts `kind='manual'` and `status='refunded'` (insert probes — **DELETE the probe rows after asserting**, so the down migration exercises a clean narrowing); `UNIQUE(tenant_id, invoice_number)` exists (duplicate insert errors). Migrate down to 62 → charges lose the new columns, tables dropped, kind/status CHECKs narrowed (assert a `manual` insert now fails).

Run: `cd backend && go test ./internal/db/ -run TestMigration0063 -timeout 300s` → FAIL (`no migration found for version 63`).

- [ ] **Step 1.2: the migration.** `backend/migrations/0063_invoices_payments.up.sql`:

```sql
-- Finance slice 2: invoices (numbered grouping of charges) + payments (settlement
-- events) + the charges evolution the finance spec's data model defines. Charges stay
-- the atomic ledger; an invoice's line items ARE its charges (charges.invoice_id).
CREATE TABLE invoices (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    invoice_number     integer NOT NULL,
    holder_user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void','refunded')),
    memo               text NOT NULL DEFAULT '',
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL, -- NULL = system-generated
    issued_at          timestamptz NOT NULL DEFAULT now(),
    paid_at            timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, invoice_number)
);
CREATE INDEX idx_invoices_tenant ON invoices (tenant_id);
CREATE INDEX idx_invoices_holder ON invoices (holder_user_id);
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- One row per settlement event. Slice 2 writes offline records (cash/check/other,
-- status succeeded); slice 3 adds card payments via Stripe Checkout.
CREATE TABLE payments (
    id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    holder_user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_cents               integer NOT NULL CHECK (amount_cents >= 0),
    method                     text NOT NULL CHECK (method IN ('card','cash','check','other')),
    status                     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','refunded')),
    stripe_checkout_session_id text,
    stripe_payment_intent_id   text,
    reference                  text NOT NULL DEFAULT '',
    recorded_by                uuid REFERENCES users(id) ON DELETE SET NULL,
    refunded_by                uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at                 timestamptz NOT NULL DEFAULT now(),
    succeeded_at               timestamptz,
    refunded_at                timestamptz
);
CREATE UNIQUE INDEX payments_checkout_session_key ON payments (stripe_checkout_session_id)
    WHERE stripe_checkout_session_id IS NOT NULL;
CREATE INDEX idx_payments_tenant ON payments (tenant_id);
CREATE INDEX idx_payments_holder ON payments (holder_user_id);
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payments
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- Charges: link to invoice + payment, widen kind (manual = HM ad-hoc line;
-- convenience_fee lands in slice 3) and status (refunded lands in slice 3).
ALTER TABLE charges ADD COLUMN invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL;
ALTER TABLE charges ADD COLUMN payment_id uuid REFERENCES payments(id) ON DELETE SET NULL;
ALTER TABLE charges ADD COLUMN refunded_at timestamptz;
CREATE INDEX idx_charges_invoice ON charges (invoice_id);
ALTER TABLE charges DROP CONSTRAINT charges_kind_check;
ALTER TABLE charges ADD CONSTRAINT charges_kind_check
    CHECK (kind IN ('permit_fee','waitlist_fee','convenience_fee','manual'));
ALTER TABLE charges DROP CONSTRAINT charges_status_check;
ALTER TABLE charges ADD CONSTRAINT charges_status_check
    CHECK (status IN ('owed','paid','void','refunded'));

-- Backfill: wrap every existing OWED, un-invoiced charge into one open invoice per
-- (tenant, holder) so pre-existing balances are presentable/payable. Paid/void history
-- stays un-invoiced. Numbers are per-tenant sequential in holder-creation order.
WITH holders AS (
    SELECT tenant_id, holder_user_id, MIN(created_at) AS first_charge
    FROM charges WHERE status = 'owed' AND invoice_id IS NULL
    GROUP BY tenant_id, holder_user_id
), numbered AS (
    SELECT tenant_id, holder_user_id,
           ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY first_charge, holder_user_id) AS n
    FROM holders
), created AS (
    INSERT INTO invoices (tenant_id, invoice_number, holder_user_id, status, memo)
    SELECT tenant_id, n, holder_user_id, 'open', 'Outstanding balance'
    FROM numbered
    RETURNING id, tenant_id, holder_user_id
)
UPDATE charges c SET invoice_id = created.id
FROM created
WHERE c.tenant_id = created.tenant_id AND c.holder_user_id = created.holder_user_id
  AND c.status = 'owed' AND c.invoice_id IS NULL;
```

`0063_invoices_payments.down.sql` (charges first — they reference both tables; new-value rows must be rewritten before narrowing, mirroring 0026/0037):

```sql
UPDATE charges SET status = 'void' WHERE status = 'refunded';
UPDATE charges SET kind = 'permit_fee' WHERE kind IN ('convenience_fee','manual');
ALTER TABLE charges DROP CONSTRAINT charges_kind_check;
ALTER TABLE charges ADD CONSTRAINT charges_kind_check CHECK (kind IN ('permit_fee','waitlist_fee'));
ALTER TABLE charges DROP CONSTRAINT charges_status_check;
ALTER TABLE charges ADD CONSTRAINT charges_status_check CHECK (status IN ('owed','paid','void'));
ALTER TABLE charges DROP COLUMN refunded_at;
ALTER TABLE charges DROP COLUMN payment_id;
ALTER TABLE charges DROP COLUMN invoice_id;
DROP TABLE payments;
DROP TABLE invoices;
```

- [ ] **Step 1.3:** Append `- "migrations/0063_invoices_payments.up.sql"` after the 0062 line in `backend/sqlc.yaml`.
- [ ] **Step 1.4:** Run the migration test → PASS.
- [ ] **Step 1.5: Commit** — `feat(finance): migration 0063 — invoices + payments; charges gain invoice/payment links; owed-charge backfill`.

---

### Task 2: Queries + sqlc regen

**Files:** create `backend/queries/invoices.sql`; modify `backend/queries/charges.sql`; regen `make sqlc`.

- [ ] **Step 2.1:** `backend/queries/invoices.sql`:

```sql
-- Invoices + payments (tenant-scoped, RLS — run via WithTenantTx).

-- name: NextInvoiceNumber :one
-- Per-tenant monotonic (RLS scopes the MAX). UNIQUE(tenant_id, invoice_number) is the
-- backstop against a low-volume race — the applicationReference pattern.
SELECT COALESCE(MAX(invoice_number), 0) + 1 FROM invoices;

-- name: CreateInvoice :one
INSERT INTO invoices (tenant_id, invoice_number, holder_user_id, memo, created_by_user_id)
VALUES ($1, $2, $3, $4, sqlc.narg(created_by_user_id))
RETURNING id, invoice_number, issued_at;

-- name: AttachChargeToInvoice :exec
UPDATE charges SET invoice_id = $2 WHERE id = $1;

-- name: GetInvoice :one
SELECT i.id, i.invoice_number, i.holder_user_id, i.status, i.memo, i.created_by_user_id,
       i.issued_at, i.paid_at,
       u.email AS holder_email, ident.display_name AS holder_name
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
WHERE i.id = $1;

-- name: ListInvoicesForTenant :many
SELECT i.id, i.invoice_number, i.holder_user_id, i.status, i.memo, i.issued_at, i.paid_at,
       u.email AS holder_email, ident.display_name AS holder_name,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status <> 'void'), 0)::int AS total_cents,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0)::int AS balance_cents
FROM invoices i
JOIN users u ON u.id = i.holder_user_id
LEFT JOIN identities ident ON ident.id = u.identity_id
WHERE (sqlc.narg(status)::text IS NULL OR i.status = sqlc.narg(status))
ORDER BY i.created_at DESC;

-- name: ListInvoicesByHolder :many
SELECT i.id, i.invoice_number, i.status, i.memo, i.issued_at, i.paid_at,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status <> 'void'), 0)::int AS total_cents,
       COALESCE((SELECT SUM(c.amount_cents) FROM charges c WHERE c.invoice_id = i.id AND c.status = 'owed'), 0)::int AS balance_cents
FROM invoices i
WHERE i.holder_user_id = $1
ORDER BY i.created_at DESC;

-- name: ListChargesForInvoice :many
SELECT id, holder_user_id, kind, permit_id, application_id, invoice_id, description,
       amount_cents, gl_code, status, method, reference, paid_at, created_at
FROM charges WHERE invoice_id = $1 ORDER BY created_at;

-- name: SetInvoiceStatus :exec
-- paid_at is stamped when entering 'paid' and cleared when leaving it.
UPDATE invoices SET status = $2,
  paid_at = CASE WHEN $2 = 'paid' THEN COALESCE(paid_at, now()) ELSE NULL END
WHERE id = $1;

-- name: CreatePayment :one
-- Slice 2 writes offline records: method cash/check/other, status 'succeeded'.
INSERT INTO payments (tenant_id, holder_user_id, amount_cents, method, status, reference, recorded_by, succeeded_at)
VALUES ($1, $2, $3, $4, 'succeeded', $5, sqlc.narg(recorded_by), now())
RETURNING id;

-- name: MarkInvoiceChargesPaid :exec
UPDATE charges SET status='paid', method=$2, reference=$3, paid_at=now(),
  recorded_by=sqlc.narg(recorded_by), payment_id=$4
WHERE invoice_id=$1 AND status='owed';
```

- [ ] **Step 2.2:** In `backend/queries/charges.sql`:
  - `RecordChargePayment` gains `payment_id`: `UPDATE charges SET status='paid', method=$2, reference=$3, paid_at=now(), recorded_by=sqlc.narg(recorded_by), payment_id=sqlc.narg(payment_id) WHERE id=$1 AND status='owed';`
  - New: `-- name: GetChargeForPayment :one` → `SELECT id, holder_user_id, amount_cents, invoice_id, status FROM charges WHERE id = $1;`
  - `VoidOwedChargesForPermit` and `VoidOwedWaitlistChargesForApplication` become `:many` RETURNING `invoice_id` so callers can sync invoice statuses: e.g. `UPDATE charges SET status='void' WHERE permit_id=$1 AND status='owed' RETURNING invoice_id;` (same for the waitlist variant). ⚠️ Their gen signatures change from `:exec` — **FOUR call sites** are updated in Task 5: `applications/revoke.go:45` (permit variant) and the waitlist variant's three callers — `service.go:648` (Withdraw), `service.go:853` (reject path), `waitlist.go:435` (decline-offer teardown). Every one of them applies the invoice-status sync, not just a compile fix.
  - The three charge list queries (`ListChargesForTenant`, `ListChargesByHolder`, `ListChargesForPermitRecord`) each add `invoice_id` to their column list (after `application_id`).

- [ ] **Step 2.3:** `make sqlc` (PATH note: `export PATH="$(go env GOPATH)/bin:$PATH"`). Expected: clean gen; compile breaks in billing/applications until Tasks 3–5.
- [ ] **Step 2.4: Commit** — `feat(finance): invoice + payment queries; charges carry invoice/payment links`.

---

### Task 3: `billing` invoice core (pure helpers TDD'd)

**Files:** create `backend/internal/billing/invoices.go` + `backend/internal/billing/invoices_test.go`; modify `backend/internal/billing/service.go` (Charge DTO + mappers gain `InvoiceID`).

- [ ] **Step 3.1: failing unit tests** (`invoices_test.go`, package `billing` — internal):

```go
package billing

import (
	"testing"
	"time"
)

func TestInvoiceReference(t *testing.T) {
	at := time.Date(2026, 9, 18, 12, 0, 0, 0, time.UTC)
	if got := InvoiceReference(at, 42); got != "2026-0042" {
		t.Fatalf("InvoiceReference = %q, want 2026-0042", got)
	}
}

func TestInvoiceStatusFor(t *testing.T) {
	cases := []struct {
		name  string
		lines []string
		want  string
	}{
		{"any owed -> open", []string{"owed", "paid"}, "open"},
		{"all paid -> paid", []string{"paid", "paid"}, "paid"},
		{"paid+void -> paid", []string{"paid", "void"}, "paid"},
		{"all void -> void", []string{"void", "void"}, "void"},
		{"no lines -> open", []string{}, "open"},
	}
	for _, c := range cases {
		if got := invoiceStatusFor(c.lines); got != c.want {
			t.Fatalf("%s: got %q want %q", c.name, got, c.want)
		}
	}
}
```

Run: `go test ./internal/billing/ -run 'TestInvoiceReference|TestInvoiceStatusFor'` → FAIL (undefined).

- [ ] **Step 3.2: implement** `backend/internal/billing/invoices.go` (core + tx helpers; service methods come in Task 4):

```go
package billing

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

var (
	// ErrInvoiceNotFound: unknown invoice id in this tenant (→ 404).
	ErrInvoiceNotFound = errors.New("invoice not found")
	// ErrNoOwedLines: record-payment on an invoice with nothing owed (→ 409).
	ErrNoOwedLines = errors.New("invoice has no owed lines")
	// ErrInvoiceHasPayments: void on an invoice with a paid line (→ 409; refund is slice 3).
	ErrInvoiceHasPayments = errors.New("invoice has paid lines")
	// ErrBadInvoiceInput: manual-invoice validation failure (→ 400).
	ErrBadInvoiceInput = errors.New("invalid invoice input")
)

// Invoice is the presentment grouping of charges. Reference is the display number
// ("2026-0042" — the applicationReference pattern); the UUID stays the routing key.
type Invoice struct {
	ID           uuid.UUID  `json:"id"`
	Number       int        `json:"number"`
	Reference    string     `json:"reference"`
	Status       string     `json:"status"`
	Memo         string     `json:"memo"`
	IssuedAt     time.Time  `json:"issuedAt"`
	PaidAt       *time.Time `json:"paidAt"`
	HolderUserID uuid.UUID  `json:"holderUserId"`
	HolderEmail  string     `json:"holderEmail"`
	HolderName   *string    `json:"holderName"`
	TotalCents   int        `json:"totalCents"`
	BalanceCents int        `json:"balanceCents"`
	Charges      []Charge   `json:"charges"` // populated on detail reads
}

// InvoiceReference renders the human-readable per-tenant invoice number as
// "{issued_year}-{NNNN}". The sequence does NOT reset per year.
func InvoiceReference(issuedAt time.Time, n int) string {
	return fmt.Sprintf("%d-%04d", issuedAt.Year(), n)
}

// invoiceStatusFor derives the stored invoice status from its line statuses:
// all-void → void; no owed and ≥1 paid → paid; anything else (incl. no lines) → open.
// 'refunded' is only ever written by the slice-3 refund flow, never derived here.
func invoiceStatusFor(lineStatuses []string) string {
	if len(lineStatuses) == 0 {
		return "open"
	}
	owed, paid, void := 0, 0, 0
	for _, s := range lineStatuses {
		switch s {
		case "owed":
			owed++
		case "paid", "refunded":
			paid++
		case "void":
			void++
		}
	}
	switch {
	case void == len(lineStatuses):
		return "void"
	case owed == 0 && paid > 0:
		return "paid"
	default:
		return "open"
	}
}

// CreateInvoiceTx creates one invoice wrapping the given (already-inserted) charges,
// inside the CALLER'S tenant tx — the lifecycle raise sites (grant/renewal/waitlist)
// and the manual-invoice flow both go through here so numbering lives in one place.
// createdBy nil = system-generated.
func CreateInvoiceTx(ctx context.Context, q *gen.Queries, tenantID, holderID uuid.UUID, chargeIDs []uuid.UUID, memo string, createdBy *uuid.UUID) (uuid.UUID, string, error) {
	n, err := q.NextInvoiceNumber(ctx)
	if err != nil {
		return uuid.Nil, "", err
	}
	row, err := q.CreateInvoice(ctx, gen.CreateInvoiceParams{
		TenantID: tenantID, InvoiceNumber: int32(n), HolderUserID: holderID,
		Memo: memo, CreatedByUserID: pgUUID(createdBy),
	})
	if err != nil {
		return uuid.Nil, "", err
	}
	for _, cid := range chargeIDs {
		if err := q.AttachChargeToInvoice(ctx, gen.AttachChargeToInvoiceParams{ID: cid, InvoiceID: pgUUID(&row.ID)}); err != nil {
			return uuid.Nil, "", err
		}
	}
	return row.ID, InvoiceReference(row.IssuedAt.Time, int(row.InvoiceNumber)), nil
}

// syncInvoiceStatusTx recomputes + stores an invoice's status from its lines. Safe to
// call with uuid.Nil / a charge that has no invoice (no-op). Runs in the caller's tx.
func syncInvoiceStatusTx(ctx context.Context, q *gen.Queries, invoiceID uuid.UUID) error {
	if invoiceID == uuid.Nil {
		return nil
	}
	lines, err := q.ListChargesForInvoice(ctx, pgUUID(&invoiceID))
	if err != nil {
		return err
	}
	statuses := make([]string, 0, len(lines))
	for _, l := range lines {
		statuses = append(statuses, l.Status)
	}
	return q.SetInvoiceStatus(ctx, gen.SetInvoiceStatusParams{ID: invoiceID, Status: invoiceStatusFor(statuses)})
}
```

  (Adapt generated param field names/types after `make sqlc` — e.g. `AttachChargeToInvoiceParams.InvoiceID` may be `pgtype.UUID`; `CreateInvoiceRow.IssuedAt` is `pgtype.Timestamptz`. `pgUUID` already exists in `service.go`.)
  Also in `service.go`: add `InvoiceID *uuid.UUID \`json:"invoiceId"\`` to the `Charge` DTO and `InvoiceID: uuidPtr(r.InvoiceID),` to the three row mappings (the row structs gained the column in Task 2).

- [ ] **Step 3.3:** `go test ./internal/billing/ -run 'TestInvoiceReference|TestInvoiceStatusFor'` → PASS; `go build ./...` → the `applications` package still breaks on the `:many` void queries (expected until Task 5; if desired, keep the old `:exec` names compiling by doing Task 5's two call-site edits now — otherwise proceed, the Task 5 gate covers it).
- [ ] **Step 3.4: Commit** — `feat(finance): billing invoice core — reference, status derivation, tx create/sync helpers`.

---

### Task 4: OpenAPI + service methods + handlers + routes

**Files:** modify `openapi/openapi.yaml`; extend `backend/internal/billing/invoices.go` (service methods) + `service.go` (RecordPayment upgrade); create `backend/internal/api/invoice_handlers.go`; modify `backend/internal/api/router.go`.

- [ ] **Step 4.1: OpenAPI.** Schemas (components; note `Charge` gains optional nullable `invoiceId: { type: string, format: uuid, nullable: true }`):

```yaml
    Invoice:
      type: object
      required: [id, reference, status, memo, issuedAt, totalCents, balanceCents]
      # holderUserId/holderEmail/holderName are optional: ListInvoicesByHolder doesn't
      # join the holder (it's the caller), so /invoices/mine items omit them.
      properties:
        id: { type: string, format: uuid }
        reference: { type: string, example: "2026-0042", description: "Human-readable per-tenant invoice number" }
        status: { type: string, enum: [open, paid, void, refunded] }
        memo: { type: string }
        issuedAt: { type: string, format: date-time }
        paidAt: { type: string, format: date-time, nullable: true }
        totalCents: { type: integer, description: "sum of non-void lines" }
        balanceCents: { type: integer, description: "sum of owed lines" }
        holderUserId: { type: string, format: uuid }
        holderEmail: { type: string }
        holderName: { type: string, nullable: true }
        charges: { type: array, items: { $ref: "#/components/schemas/Charge" }, description: "line items (detail reads)" }
    InvoiceLineInput:
      type: object
      required: [description, amountCents, glCodeId]
      properties:
        description: { type: string }
        amountCents: { type: integer }
        glCodeId: { type: string, format: uuid }
    CreateInvoiceRequest:
      type: object
      required: [holderUserId, lines]
      properties:
        holderUserId: { type: string, format: uuid }
        memo: { type: string }
        lines: { type: array, items: { $ref: "#/components/schemas/InvoiceLineInput" }, minItems: 1 }
```

  Paths (house conventions; boater reads under the authed group, admin under `/admin`):
  - `GET /invoices/mine` — `listMyInvoices` → 200 `{ invoices: [Invoice] }` (required `[invoices]`); 401.
  - `GET /invoices/{id}` — `getInvoice` → 200 Invoice (with `charges`); 401; **404** (unknown OR not the caller's and not admin — no leak).
  - `GET /admin/invoices` — `listInvoices`, optional query `status` → 200 `[Invoice]`; 401/403.
  - `POST /admin/invoices` — `createInvoice` (body CreateInvoiceRequest) → 200 Invoice; 400 invalid input; 401/403.
  - `POST /admin/invoices/{id}/resend` — `resendInvoice` → 204; 401/403/404.
  - `POST /admin/invoices/{id}/void` — `voidInvoice` → 204; 401/403/404; 409 has paid lines.
  - `POST /admin/invoices/{id}/record-payment` — `recordInvoicePayment` (body `required: [method]`, `method: { type: string, enum: [cash, check, other] }`, optional `reference`) → 204; 400; 401/403/404; 409 nothing owed.

  `make generate`.

- [ ] **Step 4.2: service methods** (append to `invoices.go`). All in one `WithTenantTx` each; internal row→DTO mappers shared:

```go
// invoiceFromParts assembles the DTO (detail includes lines; lists pass nil lines).
// GetInvoiceDetail loads the invoice + lines and computes totals from the lines.
func (s *Service) GetInvoiceDetail(ctx context.Context, tid, id uuid.UUID) (Invoice, error)
// pgx.ErrNoRows → ErrInvoiceNotFound. Totals: total = Σ non-void, balance = Σ owed.

func (s *Service) ListInvoices(ctx context.Context, tid uuid.UUID, status *string) ([]Invoice, error)
func (s *Service) ListMyInvoices(ctx context.Context, tid, holder uuid.UUID) ([]Invoice, error)

// CreateManualInvoice: validates (≥1 line; each description non-empty, amount > 0,
// glCodeId resolves via q.GetGLCode under RLS → else ErrBadInvoiceInput), inserts one
// 'manual' charge per line (gl_code = the registry entry's code text, snapshot rule),
// wraps them via CreateInvoiceTx (createdBy = adminID), returns the detail.
func (s *Service) CreateManualInvoice(ctx context.Context, tid, holderID uuid.UUID, lines []ManualLine, memo string, adminID uuid.UUID) (Invoice, error)
// type ManualLine struct { Description string; AmountCents int; GLCodeID uuid.UUID }
// The holder must exist in this tenant: q.GetInvoice's JOIN would catch it late — instead
// let the charges INSERT's users FK/RLS surface it; map FK violation → ErrBadInvoiceInput
// via pgerr (or pre-check with an existing user-get query if one is available in gen).

// VoidInvoice: load lines; any status=='paid' → ErrInvoiceHasPayments; void the owed
// lines (UPDATE ... WHERE invoice_id AND status='owed' — reuse MarkInvoiceChargesPaid's
// shape via a new small query VoidInvoiceCharges in invoices.sql:
//   -- name: VoidInvoiceCharges :exec
//   UPDATE charges SET status='void' WHERE invoice_id=$1 AND status='owed';
// ), then syncInvoiceStatusTx. Unknown id → ErrInvoiceNotFound.
func (s *Service) VoidInvoice(ctx context.Context, tid, id uuid.UUID) error

// RecordInvoicePayment: method ∈ {cash,check,other} else ErrInvalidMethod; load lines;
// owed total == 0 → ErrNoOwedLines; CreatePayment (amount = owed total) →
// MarkInvoiceChargesPaid (payment id) → syncInvoiceStatusTx (→ paid).
func (s *Service) RecordInvoicePayment(ctx context.Context, tid, id uuid.UUID, method, reference string, adminID uuid.UUID) error
```

  And upgrade the existing per-charge `RecordPayment` (`service.go:125`): inside the tx, `GetChargeForPayment` first — **map `pgx.ErrNoRows` → return nil AND treat `status != 'owed'` as return nil**, preserving today's silent-no-op/204 semantics (the guarded `:exec` UPDATE never erred on unknown ids; don't turn that into a 500). Then `CreatePayment` for the single charge amount, pass the payment id into `RecordChargePayment`, then `syncInvoiceStatusTx(ctx, q, chargeInvoiceID)`. Same for `Void` (per-charge): load via `GetChargeForPayment` first (same nil-on-missing rule), `VoidCharge`, then sync via the charge's invoice.

- [ ] **Step 4.3: handlers** (`backend/internal/api/invoice_handlers.go`). Mapper `invoiceToAPI(billing.Invoice, includeCharges bool) Invoice` (reuses `chargeToAPI`; add `InvoiceId` mapping there too). Handlers follow the established idioms:
  - `ListMyInvoices`: `tenancy.FromContext` + `auth.IdentityFrom` + `id.IsTenantMember()` (the `GetMyCharges` pattern, `billing_handlers.go:92`) → `s.billing.ListMyInvoices(ctx, t.ID, id.MembershipID)`.
  - `GetInvoice`: tenant + identity required; load `s.billing.GetInvoiceDetail`; allow when `id.IsAdminHere()` OR `inv.HolderUserID == id.MembershipID`, else return the 404 response (no leak); `ErrInvoiceNotFound` → 404.
  - `ListInvoices`/`CreateInvoice`/`VoidInvoice`/`RecordInvoicePayment`: `adminTenant(ctx)` (+ `auth.IdentityFrom` for the acting admin id where recorded); sentinel map: `ErrBadInvoiceInput`/`ErrInvalidMethod` → 400, `ErrInvoiceNotFound` → 404, `ErrNoOwedLines`/`ErrInvoiceHasPayments` → 409.
  - `ResendInvoice`: `adminTenant` → `s.apps.SendInvoiceEmail(ctx, tid, req.Id, hostFrom(ctx))` (Task 5 adds it; returns `applications.ErrNotFound`-equivalent → 404) → 204.
- [ ] **Step 4.4: routes** (`router.go`): boater group (`RequireTenant`+`RequireAuth`, next to `/charges/mine`): `r.Get("/invoices/mine", si.ListMyInvoices)`, `r.Get("/invoices/{id}", si.GetInvoice)`. Admin group (next to the charges block): `r.Get("/admin/invoices", si.ListInvoices)`, `r.Post("/admin/invoices", si.CreateInvoice)`, `r.Post("/admin/invoices/{id}/resend", si.ResendInvoice)`, `r.Post("/admin/invoices/{id}/void", si.VoidInvoice)`, `r.Post("/admin/invoices/{id}/record-payment", si.RecordInvoicePayment)`.
- [ ] **Step 4.5:** `go build ./...` clean except the applications void-query call sites (Task 5). Commit — `feat(finance): invoice endpoints — list/detail/manual/void/record-payment (payments rows)`.

---

### Task 5: Lifecycle wiring — auto-invoice + email at every raise site

**Files:** modify `backend/internal/applications/{service.go,renewal.go,waitlist.go,revoke.go,email.go}`.

- [ ] **Step 5.1: the invoice email** (`email.go`). Add:

```go
// invoiceLink points at the boater invoice page for this invoice.
func (s *Service) invoiceLink(host string, invoiceID uuid.UUID) string {
	return strings.TrimSuffix(s.resetLink(host), "/reset") + "/invoices/" + invoiceID.String()
}

// SendInvoiceEmail loads an invoice + its lines and emails the holder the invoice
// document (kind "invoice", tracked). Used post-commit by every auto-generating
// lifecycle flow AND by the admin resend endpoint. Unknown id → billing.ErrInvoiceNotFound.
func (s *Service) SendInvoiceEmail(ctx context.Context, tenantID, invoiceID uuid.UUID, host string) error
```

  Implementation: `s.billing.GetInvoiceDetail(ctx, tenantID, invoiceID)` (add a `billing *billing.Service` field to `applications.Service` — wire in `NewService`; `applications` already receives everything it needs in `cmd/server/main.go` + the test constructors: **`applications.NewService` gains a `billingsvc *billing.Service` param; update all constructor call sites** — main.go + the 3 e2e env helpers + any service tests, grep `applications.NewService(`). Build the message:

```go
brand := s.brandForTenant(ctx, tenantID)
body := []string{fmt.Sprintf("Invoice %s from %s.", inv.Reference, brand.Name)}
for _, c := range inv.Charges {
	if c.Status == "void" { continue }
	body = append(body, fmt.Sprintf("%s — $%.2f", c.Description, float64(c.AmountCents)/100))
}
if inv.BalanceCents > 0 {
	body = append(body,
		fmt.Sprintf("Total due: $%.2f.", float64(inv.BalanceCents)/100),
		"You can pay by check or cash directly to the harbormaster's office; they'll mark it paid.")
} else {
	body = append(body, "This invoice is settled — no payment is due.")
}
m := email.Message{Brand: brand, Preheader: "Invoice " + inv.Reference,
	Heading: "Invoice " + inv.Reference,
	Body:    body,
	Button:  &email.Button{Text: "View invoice", URL: s.invoiceLink(host, inv.ID)}}
meta := emailMeta{Kind: "invoice", RecipientUserID: &inv.HolderUserID}
// email_messages has no invoice FK — link the audit row to the first line's
// application/permit when present so it still lands on the record's activity list.
for _, c := range inv.Charges {
	if c.ApplicationID != nil && meta.ApplicationID == nil { meta.ApplicationID = c.ApplicationID }
	if c.PermitID != nil && meta.PermitID == nil { meta.PermitID = c.PermitID }
}
s.sendRendered(ctx, tenantID, inv.HolderEmail, "Invoice "+inv.Reference+" — "+brand.Name, m, meta)
```

- [ ] **Step 5.2: wrap the four raise sites.** Pattern at each — inside the tx, right after `CreateCharge` (capture its returned id), call `billing.CreateInvoiceTx(ctx, q, tenantID, holderID, []uuid.UUID{chargeID}, memo, nil)` capturing `invoiceID`; post-commit (next to the existing `sendStatus` call), `if invoiceID != uuid.Nil { _ = s.SendInvoiceEmail(ctx, tenantID, invoiceID, host) }` (best-effort — never fail the flow on mail).
  1. **Grant** — `service.go` `transition` (~L1119): memo `gi.Name + " permit"`. The tx closure needs to export `invoiceID` via a captured var (the `grantedPermitID` pattern already used there).
  2. **Renewal** — `renewal.go` (~L112): memo `p.PermitTypeName + " permit renewal"`; the post-commit block already exists for `notifyAdminsPermitNeedsNumber`. `RenewPermit`'s signature has no `host` — it does (check L68: no host param; the handler calls it… find `RenewPermit` handler for host threading: pass `hostFrom(ctx)` through a new `host string` param, updating the one handler call site).
  3. **Waitlist fee** — `waitlist.go` `raiseWaitlistFee` (L19): return the created `invoiceID` (and charge id) so BOTH callers (submit path `service.go:532`, HM `Waitlist` L67) can email post-commit; memo `typeName + " waitlist fee"` (thread the type name or use the charge description already built there).
  4. **Freed-mooring accept** — `waitlist.go` `acceptFreedMooringOffer` (~L336): same as grant.
- [ ] **Step 5.3: void-path sync.** The two void queries now return invoice ids (`:many`):
  - `revoke.go:45`: `ids, err := q.VoidOwedChargesForPermit(...)` then for each distinct non-null id → `billing.SyncInvoiceStatusTx(ctx, q, id)` — **export** `SyncInvoiceStatusTx` (rename the Task-3 helper to exported; billing's own internal uses keep working).
  - The waitlist-fee void call site (grep `VoidOwedWaitlistChargesForApplication` in applications — withdraw/reject path): same treatment.
- [ ] **Step 5.4: e2e.** Extend/add `backend/internal/api/invoices_e2e_test.go` (env: `setupMapAPI`; mailer: `e.mail`):
  - Grant a priced permit type → exactly ONE invoice exists for the holder; its line is the permit_fee charge; `GET /invoices/mine` (as the boater) shows reference `2026-0001`, balance = price; the captured mail to the boater includes subject prefix `Invoice 2026-0001` and HTML containing `/invoices/` + the id; `email_messages` gained a `kind='invoice'` row (query via superPool).
  - `GET /invoices/{id}` as the holder → 200 with charges; as another boater → 404; as admin → 200; unknown id → 404.
  - Renewal (reuse the renewal e2e fixture pattern from `permit_renewal_e2e_test.go`) → a SECOND invoice, number 2.
  - Waitlist join with a waitlist fee → invoice + email; withdrawing the app voids the fee AND flips that invoice to `void`. A second waitlisted app whose **offer is declined (leave)** exercises the `waitlist.go:435` teardown: fee voided + its invoice `void` too.
  - Manual invoice: admin `POST /admin/invoices` with two lines (one created via `glCodeID(t, admin, "6000-MISC")`) → 200 with `totalCents` = sum, lines carry the snapshotted gl code text; boater sees it in `/invoices/mine`; invalid: empty lines → 400, zero amount → 400, unknown glCodeId → 400, non-admin → 403.
  - `record-payment` (invoice-level, `method=check`, reference) → 204; detail shows status `paid`, `paidAt` set, every line paid with method check; a `payments` row exists with `amount_cents` = former balance and `status='succeeded'`; second call → 409 (`ErrNoOwedLines`).
  - `void` on an invoice with a paid line → 409; on an open one → 204 + lines void + status void.
  - `resend` → 204 and a second captured `Invoice …` email; unknown → 404.
  - Per-charge `POST /admin/charges/{id}/record-payment` (existing endpoint) on an invoice's only owed line → the invoice flips to `paid` and a payments row exists.
- [ ] **Step 5.5:** `go build ./... && go test ./internal/api/ -run TestInvoice -timeout 600s` → PASS. Then the FULL backend suite → PASS (minus the known ingest failure). Commit — `feat(finance): auto-invoice every lifecycle charge + tracked invoice email; void/payment sync`.

---

### Task 6: Web — boater invoice page

**Files:** create `web/src/pages/InvoiceShow.tsx` + `InvoiceShow.test.tsx`; modify `web/src/App.tsx`, `backend/internal/webui/embed.go`, `web/src/pages/MyApplications.tsx` (+ its test).

- [ ] **Step 6.1: failing test** (`InvoiceShow.test.tsx`, MSW+RTL): renders reference heading ("Invoice 2026-0042"), municipality-branded header, line rows with amounts, "Total due" amber when balance>0, the pay-by-mail card, `paid` invoice shows "Paid" badge + paid date and NO pay instructions; 404 → not-found state with a link to `/applications`.
- [ ] **Step 6.2: the page.** `/invoices/:id`, `usePageTitle("Invoice")`, `RequireAuth`; fetch `GET /invoices/{id}`; document layout (PageShell `maxWidth="max-w-2xl"`): brand-colored header band (`useBrand`), reference + issued date + status badge (local `InvoiceStatusBadge`: open=amber "Open", paid=green, void=slate strikethrough, refunded=violet), memo when present, a lines list (description · `ChargeStatusBadge` · amount) using the shared `money()` formatter, a total row, then: balance>0 → amber "Balance due $X — pay by check or cash directly to the harbormaster; they'll mark it paid." (a "Pay online" button lands in slice 3); paid → green settled line. Back link `/applications`.
- [ ] **Step 6.3: wiring.** `App.tsx` route (`RequireAuth`, next to `/permits/:key`); `webui/embed.go` routeTable `{[]string{"invoices", ":id"}, "Invoice", "…"}` (mirror the `/permits/:key` entry's description shape).
- [ ] **Step 6.4: MyApplications linkage.** `ChargeLines`' `linkify` target prefers the invoice: `c.invoiceId ? `/invoices/${c.invoiceId}` : (existing fallback)`. (The invoice *reference* is not on the `Charge` shape — keep the existing link label.) Extend `MyApplications.test.tsx`'s charge fixtures with `invoiceId` and assert the link href.
- [ ] **Step 6.5:** `pnpm --filter web test -- --run` → PASS. Commit — `feat(finance): boater invoice page (/invoices/:id) + charge→invoice links`.

---

### Task 7: Web — HM invoices on the console Payments tab

**Files:** modify `web/src/pages/AdminConsole.tsx` + `web/src/pages/AdminConsole.test.tsx` (or a new `AdminConsole.invoices.test.tsx`).

- [ ] **Step 7.1: failing test:** Payments tab renders an **Invoices** section above Charges: rows `2026-0042 · holder · $total · status badge`; an open invoice row exposes Record payment (method select + reference → POST `record-payment`, asserts 204 refetch), Void (confirm → POST), Resend (POST → flash); "New invoice" opens a form (holder select from `GET /admin/harbor/users`, memo, dynamic lines: description + amount $ + `GLCodeSelect`), submit POSTs `/admin/invoices` with cents + glCodeId and flashes success.
- [ ] **Step 7.2: implement** `InvoicesView` inside `AdminConsole.tsx` (rendered by the payments tab above `ChargesView`): fetch `GET /admin/invoices` (+ status filter select reused pattern), reuse `money`, `ChargeStatusBadge` conventions, `GLCodeSelect` (needs the registry list — fetch `/admin/gl-codes` when the New-invoice form opens; `onCreate` POSTs like `AdminFinances`). Keep the component in this file per the existing console composition (ChargesView precedent); if it exceeds ~250 lines, extract `web/src/pages/AdminInvoices.tsx` and import.
- [ ] **Step 7.3:** web suite + build → PASS. Commit — `feat(finance): HM invoices — list/create/resend/void/record-payment on the console Payments tab`.

---

### Task 8: Docs + full gate

- [ ] **Step 8.1: CLAUDE.md.** In the finance section add **"Invoices (slice 2, built)"**: the billing-owns-invoices/applications-owns-email layering, migration 0063 (tables + charges evolution + backfill), the locked semantics list (numbering, status sync, one-event-one-invoice-one-email, void/record-payment rules, 404 no-leak), endpoints, the payments-table first use (offline `succeeded` records; card in slice 3), web pages, and the `email_messages`-has-no-invoice-FK note. Update the slice tracker line (slice 2 done; 3–4 pending). routeTable/App routes noted per convention #13.
- [ ] **Step 8.2: README** — one line under the finance/email section: invoices email with a view link; on staging the email lands in logs (LogMailer).
- [ ] **Step 8.3: gate.** `cd backend && go test ./... -timeout 600s` (ignore the known ingest failure) + `pnpm --filter web test -- --run` + `pnpm --filter web build`. Commit — `docs(finance): CLAUDE.md + README for slice 2 (invoices)`.

---

## Out of scope (slice 3+)
Checkout-created invoices + the never-email exception, pay-online buttons, card payments, refunds (`refunded` transitions), convenience-fee charges, partial payments. The `payments` Stripe columns stay NULL until slice 3.
