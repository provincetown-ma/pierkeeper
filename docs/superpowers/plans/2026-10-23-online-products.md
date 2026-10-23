# Products sold online — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A product the harbormaster marks "Sell online" shows under "What and where" on the harbor map and `/apply`; a member pays now or puts it on account, a guest pays now with only an email.

**Architecture:** The purchase is recorded first (a `sales` row with settlement `online`, product charges, an open invoice) through the counter sale's transaction core, then paid with the existing invoice pay panel. A guest pays through a hashed, 2-hour purchase token that the five holder payment routes accept for ONE invoice. A sweep voids unpaid online purchases after 2 hours. One receipt email, sent when the invoice becomes paid (or at once for an account purchase).

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate), OpenAPI → oapi-codegen + openapi-typescript, React + Vite + Vitest + MSW. Spec: `docs/superpowers/specs/2026-10-23-online-products-design.md`.

**Conventions that bind every task:** OpenAPI first then `make generate` (#1); sqlc for SQL (#2); refusals are `ErrorResponse {message, field}` (#9); every change ships with tests (#17); a new feed kind goes in `feed.Kinds` and the coverage test (#21); Simplified Technical English in comments and copy; CLAUDE.md updated in the same change (#12). Commit after each task to `staging`.

**Verification commands** (run from `backend/` or `web/`):
- `cd backend && go build ./... && go vet ./internal/sales/... ./internal/api/... ./internal/auth/...`
- `cd backend && go test ./internal/sales/ ./internal/applications/ -run 'Purchase|OnlineBuyer|Shop' -count=1`
- `cd backend && go test ./internal/db/ -run TestOnlineProductsMigration -count=1 -timeout 600s`
- `cd backend && go test ./internal/api/ -run 'TestShopE2E|TestActivityFeedE2E' -count=1 -timeout 1500s`
- `cd web && pnpm --filter web test -- --run src/permitform src/sales src/pages/Harbor.test.tsx && pnpm --filter web build`

---

## File map

| Area | File | Responsibility |
|---|---|---|
| DB | `backend/migrations/0088_online_products.up.sql` / `.down.sql` | `products.online_sale`, `sales.settlement` += `online`, `purchase_tokens` |
| DB | `backend/sqlc.yaml` | add 0088 to the schema list |
| DB test | `backend/internal/db/migrate_online_products_test.go` | up/down, CHECKs, RLS |
| SQL | `backend/queries/sales.sql` | `online_sale` in the product queries; `ListShopProducts`; `GetSaleByInvoice`, `ListChargesForSale`; `ListAbandonedOnlinePurchases`; `GetOnlineSaleForPayment` |
| SQL | `backend/queries/purchase_tokens.sql` (new) | `InsertPurchaseToken`, `GetPurchaseToken`, `DeletePurchaseTokensForInvoice` |
| SQL | `backend/queries/payments.sql` | `InvoiceHasPendingCheckout` |
| Contract | `openapi/openapi.yaml` | `Product.onlineSale`, `ShopProduct`, `/shop/products`, `/shop/purchases`, `PurchaseRequest/Result`, `MyAccount.accountAllowed/limitCents` |
| Go | `backend/internal/sales/products.go` | the `OnlineSale` field + validation |
| Go | `backend/internal/sales/shop.go` (new) | `ListShopProducts`, `OnlineBuyer`, `RecordOnlinePurchase`, `recordSaleTx` extraction shared with `RecordSale`, `SweepAbandonedPurchases` |
| Go | `backend/internal/sales/feed.go` | `recordPurchase` (`sale.purchased_online`), `recordPurchaseAbandoned` |
| Go | `backend/internal/sales/shop_test.go` (new) | pure helpers |
| Go | `backend/internal/feed/kinds.go` | the two kinds |
| Go | `backend/internal/auth/service.go` | `GetOrCreateMembershipCreated` |
| Go | `backend/internal/auth/purchase_token.go` (new) | `PurchaseGrant`, `RequireAuthOrPurchaseToken(store)`, `PurchaseGrantFrom` |
| Go | `backend/internal/api/shop_handlers.go` (new) | `ListShopProducts`, `CreatePurchase` |
| Go | `backend/internal/api/checkout_handlers.go`, `invoice_handlers.go` | `invoiceHolder` on the five routes |
| Go | `backend/internal/api/router.go` | the token group; the CORS header |
| Go | `backend/internal/api/sales_handlers.go` | `GetMyAccount` additions |
| Go | `backend/internal/finance/service.go`, `checkout.go` | `SetPurchaseNotifier`, called after `recordPaymentCard` |
| Go | `backend/internal/applications/purchase_email.go` (new) + `_test.go` | `SendPurchaseEmail`, `SendPurchaseEmailForPayment`, `purchaseEmailLines` |
| Go | `backend/cmd/server/main.go` | the notifier wiring; the sweep ticker |
| Go test | `backend/internal/api/shop_e2e_test.go` (new); `activity_feed_e2e_test.go` | the walk-through; the two kinds |
| Web | `web/src/auth/purchaseToken.ts` (new), `web/src/auth/csrf.ts` | the token header and the expected 401 |
| Web | `web/src/sales/ProductQuantityList.tsx` (new), `SellPage.tsx` | the shared − / + list |
| Web | `web/src/permitform/useShop.ts` (new), `ShopSection.tsx` (new), `ApplyQuickForm.tsx`, `PermitChoice.tsx` | the Products row, the basket, step 2 and the button |
| Web | `web/src/invoice/InvoicePayPanel.tsx` | `purchase` prop (the "show this" result) |
| Web | `web/src/pages/CheckoutReturn.tsx`, `web/src/App.tsx`, `web/src/auth/guards.tsx` | a guest with a token |
| Web | `web/src/sales/AdminProducts.tsx` | the Sell online select + badge |
| Web tests | `web/src/permitform/Shop.test.tsx` (new), `web/src/sales/AdminProducts.test.tsx`, `web/src/pages/Harbor.test.tsx`, `web/src/permitform/useShop.test.ts` (new) | |
| Docs | `CLAUDE.md` | a "Products sold online" section; the route/auth notes |

---

### Task 1: Migration 0088

**Files:** create `backend/migrations/0088_online_products.up.sql`, `backend/migrations/0088_online_products.down.sql`, `backend/internal/db/migrate_online_products_test.go`; modify `backend/sqlc.yaml` (add `- "migrations/0088_online_products.up.sql"` after 0087).

- [ ] **Step 1: Write the failing migration test** (`migrate_online_products_test.go`, package `db_test`, copy the shape of `migrate_products_sales_test.go`): migrate to 87, insert a tenant + a user + a GL code + a product + an invoice for the user, migrate to 88, then assert: `products.online_sale` defaults `'off'` and refuses `'later'`; `sales.settlement = 'online'` inserts (with `sold_by_user_id` NULL); `purchase_tokens` has `relforcerowsecurity` and the `tenant_isolation` policy; a token row inserts with `expires_at` and refuses a duplicate `token_hash`; `m.Steps(-1)` refuses while the `online` sale exists; after deleting it `m.Steps(-1)` succeeds and `products.online_sale` is gone; `m.Steps(1)` works again.
- [ ] **Step 2: Run it** → FAIL (`migrate to 88: file does not exist`).
- [ ] **Step 3: Write the migration.**

```sql
-- 0088 up. Products sold online from the harbor's home page.
ALTER TABLE products ADD COLUMN online_sale text NOT NULL DEFAULT 'off'
    CHECK (online_sale IN ('off','members','anyone'));

-- A purchase the person made themselves has no seller.
ALTER TABLE sales DROP CONSTRAINT sales_settlement_check;
ALTER TABLE sales ADD CONSTRAINT sales_settlement_check
    CHECK (settlement IN ('account','paid','pay_on_phone','online'));

-- A guest's short-lived key to pay ONE invoice. Only the hash is stored (convention #16).
CREATE TABLE purchase_tokens (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    invoice_id     uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    holder_user_id uuid NOT NULL,
    token_hash     text NOT NULL UNIQUE,
    expires_at     timestamptz NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, holder_user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_purchase_tokens_invoice ON purchase_tokens (invoice_id);
ALTER TABLE purchase_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_tokens
    USING      (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```

```sql
-- 0088 down. Refuse while an online purchase exists: its settlement has no older value.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM sales WHERE settlement = 'online') THEN
        RAISE EXCEPTION '0088 down: online purchases exist; they have no settlement value before 0088';
    END IF;
END $$;
DROP TABLE IF EXISTS purchase_tokens;
ALTER TABLE sales DROP CONSTRAINT sales_settlement_check;
ALTER TABLE sales ADD CONSTRAINT sales_settlement_check
    CHECK (settlement IN ('account','paid','pay_on_phone'));
ALTER TABLE products DROP COLUMN IF EXISTS online_sale;
```

(Check the CHECK constraint's real name first: `grep -n settlement backend/migrations/0082*.up.sql`; Postgres names an inline column CHECK `sales_settlement_check`. If `\d sales` in a test DB says otherwise, use that name.)

- [ ] **Step 4: Run the test** → PASS. Then `cd backend && sqlc generate` must still pass (0088 in `sqlc.yaml`).
- [ ] **Step 5: Commit** `feat(db): 0088 online products — online_sale, the online settlement, purchase_tokens`.

---

### Task 2: Queries

**Files:** `backend/queries/sales.sql`, `backend/queries/payments.sql`, create `backend/queries/purchase_tokens.sql`; run `sqlc generate`.

- [ ] **Step 1: Products.** Add `p.online_sale` to `ListProducts` and `GetProduct` (same position in both, before `p.active`); add `online_sale` to `CreateProduct` (`$8`) and `UpdateProduct` (`online_sale = COALESCE(sqlc.narg(online_sale), online_sale)`). Add:

```sql
-- name: ListShopProducts :many
-- The products a person may buy online: active, a usable GL code (the service checks the
-- placeholder), sold online. The web never sees the GL code.
SELECT p.id, p.name, p.unit, p.price_cents, p.online_sale, g.code AS gl_code, g.active AS gl_active
FROM products p JOIN gl_codes g ON g.id = p.gl_code_id
WHERE p.active AND p.online_sale <> 'off'
ORDER BY p.position, lower(p.name);
```

- [ ] **Step 2: Sales reads.**

```sql
-- name: GetSaleByInvoice :one
SELECT s.id, s.holder_user_id, s.settlement, s.total_cents, s.created_at, s.invoice_id
FROM sales s WHERE s.invoice_id = $1;

-- name: ListChargesForSale :many
SELECT id, description, quantity, unit_price_cents, amount_cents, status, product_id
FROM charges WHERE sale_id = $1 ORDER BY created_at, id;

-- name: ListAbandonedOnlinePurchases :many
-- Online purchases still open after the cut-off, with no payment made or clearing. The caller
-- also skips one with a pending checkout (InvoiceHasPendingCheckout): the lines are frozen then.
SELECT s.id AS sale_id, s.invoice_id, s.holder_user_id, s.total_cents
FROM sales s JOIN invoices i ON i.id = s.invoice_id
WHERE s.settlement = 'online' AND i.status = 'open' AND s.created_at < sqlc.arg(cutoff)
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.checkout_invoice_id = i.id AND p.status IN ('succeeded','processing'))
ORDER BY s.created_at;

-- name: GetOnlineSaleForPayment :one
-- The online purchase a payment paid, once its invoice is PAID (a part-payment leaves it
-- open, so the receipt waits for the last part). The sender reads it after the commit.
SELECT s.id AS sale_id, s.holder_user_id, s.total_cents, i.id AS invoice_id, i.invoice_number, i.issued_at,
       u.email AS holder_email, p.method, p.status AS payment_status, p.card_brand, p.card_last4
FROM payments p
JOIN sales s ON s.invoice_id = p.checkout_invoice_id AND s.settlement = 'online'
JOIN invoices i ON i.id = s.invoice_id
JOIN users u ON u.id = s.holder_user_id
WHERE p.id = $1 AND i.status = 'paid';
```

- [ ] **Step 3: Tokens** (`purchase_tokens.sql`):

```sql
-- name: InsertPurchaseToken :exec
INSERT INTO purchase_tokens (tenant_id, invoice_id, holder_user_id, token_hash, expires_at)
VALUES ($1, $2, $3, $4, $5);

-- name: GetPurchaseToken :one
-- A live token with the holder's email (the checkout needs it for the Stripe session).
SELECT t.invoice_id, t.holder_user_id, u.email AS holder_email
FROM purchase_tokens t JOIN users u ON u.id = t.holder_user_id
WHERE t.token_hash = $1 AND t.expires_at > now();

-- name: DeletePurchaseTokensForInvoice :exec
DELETE FROM purchase_tokens WHERE invoice_id = $1;
```

- [ ] **Step 4: Payments** (`payments.sql`):

```sql
-- name: InvoiceHasPendingCheckout :one
-- True while an online attempt is open on the invoice; its lines are frozen then.
SELECT EXISTS (SELECT 1 FROM payments WHERE checkout_invoice_id = $1 AND channel = 'online' AND status = 'pending');
```

- [ ] **Step 5:** `cd backend && sqlc generate && go build ./...` → the build FAILS only where `GetProductRow` gained a field (`productFrom` compiles; `CreateProductParams` needs `OnlineSale`) — fix in Task 4. Commit `feat(sql): shop, purchase token and abandoned-purchase queries`.

---

### Task 3: OpenAPI contract

**Files:** `openapi/openapi.yaml`; then `make generate`.

- [ ] **Step 1:** `Product`: add `onlineSale: { type: string, enum: [off, members, anyone] }` to `properties` and `required`. `ProductInput` and `ProductUpdate`: add optional `onlineSale` (same enum). `MyAccount`: add `accountAllowed: { type: boolean }` (required) and `limitCents: { type: integer, nullable: true }`.
- [ ] **Step 2: Schemas.**

```yaml
    ShopProduct:
      type: object
      required: [id, name, unit, priceCents, buyers]
      properties:
        id: { type: string, format: uuid }
        name: { type: string }
        unit: { type: string }
        priceCents: { type: integer }
        buyers: { type: string, enum: [members, anyone], description: who may buy it online }
    PurchaseRequest:
      type: object
      required: [lines, settlement]
      properties:
        lines: { type: array, minItems: 1, maxItems: 50, items: { $ref: "#/components/schemas/SaleLineInput" } }
        settlement: { type: string, enum: [pay_now, account] }
        email: { type: string, description: "a guest's email, for the receipt (required when not signed in)" }
    PurchaseResult:
      type: object
      required: [saleId, totalCents, settlement, lines]
      properties:
        saleId: { type: string, format: uuid }
        invoiceId: { type: string, format: uuid, description: pay_now only }
        reference: { type: string, description: "the invoice reference, pay_now only" }
        totalCents: { type: integer }
        settlement: { type: string, enum: [pay_now, account] }
        lines: { type: array, items: { $ref: "#/components/schemas/SoldLine" } }
        purchaseToken: { type: string, description: "a guest's key to pay this one invoice; sent as X-Purchase-Token" }
        tokenExpiresAt: { type: string, format: date-time }
```

- [ ] **Step 3: Paths** (next to `/apply/permit-types`):

```yaml
  /shop/products:
    get:
      operationId: listShopProducts
      summary: The products a person may buy online (tenant host; sign-in optional)
      responses:
        "200": { description: products, content: { application/json: { schema: { type: array, items: { $ref: "#/components/schemas/ShopProduct" } } } } }
        "404": { description: no tenant }
  /shop/purchases:
    post:
      operationId: createPurchase
      summary: Buy products online (a member pays now or puts them on account; a guest gives an email and pays now)
      requestBody:
        required: true
        content: { application/json: { schema: { $ref: "#/components/schemas/PurchaseRequest" } } }
      responses:
        "201": { description: the purchase, content: { application/json: { schema: { $ref: "#/components/schemas/PurchaseResult" } } } }
        "400": { description: invalid, content: { application/json: { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
        "404": { description: no tenant }
        "409": { description: not allowed on account or over the limit, content: { application/json: { schema: { $ref: "#/components/schemas/ErrorResponse" } } } }
```

- [ ] **Step 4:** `make generate`; `cd backend && go build ./...` fails on the missing handlers (Task 6) — expected. Commit `feat(api): the shop contract`.

---

### Task 4: `sales` — the setting, the shop read, the purchase, the sweep

**Files:** `backend/internal/sales/products.go`, create `backend/internal/sales/shop.go`, `backend/internal/sales/shop_test.go`, modify `sale.go`, `feed.go`, `backend/internal/feed/kinds.go`.

- [ ] **Step 1: Failing unit tests** (`shop_test.go`): `OnlineBuyer("off", true)=false`, `("members", false)=false`, `("members", true)=true`, `("anyone", false)=true`; `validOnlineSale("later")=false`; `cleanPurchase` refuses settlement `paid`, an empty line list, 51 lines, quantity 0; `purchaseSentence("Jane Doe", []string{"Ice × 2 (bag @ $5.00)"}, 1000, SettleOnline) == "Jane Doe bought Ice × 2 (bag @ $5.00) online ($10.00, to pay)"` and with `SettleAccount` ends `($10.00, on account)`; `abandonedAfter(created, now)`: true at 2h+1s, false at 1h59m.
- [ ] **Step 2: Run** → FAIL (undefined).
- [ ] **Step 3: Products.** In `products.go`: `Product.OnlineSale string`, `ProductInput.OnlineSale *string`; constants `OnlineOff="off"`, `OnlineMembers="members"`, `OnlineAnyone="anyone"`; `validOnlineSale(s)`; `cleanProduct` → an unknown value → `badRequest("onlineSale", "Choose Not online, Signed-in members or Anyone with an email.")`; create defaults `off`; `productFrom` copies `r.OnlineSale`; `CreateProductParams.OnlineSale`, `UpdateProductParams.OnlineSale`; the audit detail carries `onlineSale`.
- [ ] **Step 4: Extract the core.** In `sale.go`, move the body of `RecordSale`'s tx (from `LockMemberAccount` to the `sales` row and the invoice) into

```go
// saleTx is what both the counter sale and the online purchase write in one transaction.
type saleTx struct {
    customer     uuid.UUID
    lines        []SaleLine
    settlement   string     // SettleAccount | SettlePaid | SettlePayOnPhone | SettleOnline
    method       string
    reference    string
    soldBy       *uuid.UUID // nil = the customer themselves
    memo         string     // the invoice memo
    onlineBuyer  *bool      // set for an online purchase: filters by online_sale (nil = any active product)
}
func recordSaleTx(ctx context.Context, q *gen.Queries, tid uuid.UUID, in saleTx, res *SaleResult) error
```

`RecordSale` keeps `cleanSale`, calls `recordSaleTx` with `memo: "Counter sale"`, then the feed row and the audit as today (OUTSIDE the core). Add `SettleOnline = "online"`. In the product loop, when `in.onlineBuyer != nil`, read `online_sale` too: `GetProductGLState` must select `p.online_sale` (add it to the query) and refuse with `badRequest(field, fmt.Sprintf("Line %d: %s is not sold online.", i+1, p.Name))` when `!OnlineBuyer(p.OnlineSale, *in.onlineBuyer)`; a guest on a `members` product says `"Line %d: sign in to buy %s."`. The `recorder` for `RecordInvoicePaymentTx` and `createdBy` of `CreateInvoiceTx` are `in.soldBy` (nil = system). Run the existing `TestSalesE2E` after this step to prove nothing moved: `go test ./internal/api/ -run TestSalesE2E -count=1`.
- [ ] **Step 5: The shop** (`shop.go`):

```go
// ShopProduct is what a person may buy online. No GL code.
type ShopProduct struct { ID uuid.UUID; Name, Unit string; PriceCents int; Buyers string }

func (s *Service) ListShopProducts(ctx context.Context, tid uuid.UUID) ([]ShopProduct, error) // ListShopProducts rows, drop !billing.GLCodeUsable

// OnlineBuyer says whether a product's online_sale lets this buyer buy it. Pure.
func OnlineBuyer(onlineSale string, signedIn bool) bool {
    switch onlineSale { case OnlineAnyone: return true; case OnlineMembers: return signedIn }
    return false
}

const PurchasePayNow = "pay_now"
const PurchaseTokenTTL = 2 * time.Hour

type PurchaseInput struct {
    Buyer      uuid.UUID // the membership (a guest's unclaimed one too)
    SignedIn   bool
    Lines      []SaleLine
    Settlement string    // pay_now | account
    NewAccount bool      // the handler minted the membership for this purchase (the feed row)
}
type PurchaseResult struct {
    SaleResult
    Reference     string
    Token         string    // a guest's raw token ("" for a member)
    TokenExpires  time.Time
}

func cleanPurchase(in *PurchaseInput) error // settlement ∈ {pay_now, account} else badRequest("settlement", ...); the line rules of cleanSale

// RecordOnlinePurchase: ONE WithTenantTx — recordSaleTx (settlement account → SettleAccount, else SettleOnline;
// soldBy nil; memo "Online purchase"; onlineBuyer = &in.SignedIn), then for a guest (!in.SignedIn) a token
// (auth.NewToken → HashToken → InsertPurchaseToken, expires now()+PurchaseTokenTTL), the reference
// (billing.InvoiceReference from GetInvoiceDetail? no: CreateInvoiceTx returns (id, reference) already — keep it),
// if in.NewAccount → feed person.account_created (resident actor, "An account was made for X when they bought online (no password yet)"),
// then recordPurchase (feed). Map charges_no_active_checkout → conflict as RecordSale does.
func (s *Service) RecordOnlinePurchase(ctx context.Context, tid uuid.UUID, in PurchaseInput) (PurchaseResult, error)
```

Note `auth` must not be imported by `sales` if it would cycle (`auth` does not import `sales`; check with `go list -deps`). If it does, copy the two-line token helpers into `sales/token.go` (`newToken`, `hashToken` — same SHA-256 hex so the auth middleware's `HashToken` matches). **Both sides must hash identically**; add a test that `sales.hashToken(x) == auth.HashToken(x)` if duplicated.

- [ ] **Step 6: The sweep** (`shop.go`):

```go
// abandonedCutoff is how long an unpaid online purchase keeps its invoice open.
const abandonedAfter = 2 * time.Hour

// SweepAbandonedPurchases voids every online purchase still open after 2 hours with no payment
// made or clearing and no checkout pending. Idempotent. Returns how many it voided.
func (s *Service) SweepAbandonedPurchases(ctx context.Context, tid uuid.UUID, now time.Time) (int, error) {
    // ListAbandonedOnlinePurchases(now - abandonedAfter); for each: skip if InvoiceHasPendingCheckout;
    // billing.RetryOnLockOrder(func() error { WithTenantTx: for each ListChargesForSale line with status owed →
    //   billing.VoidChargeTx; billing.SyncInvoiceStatusTx(invoice); DeletePurchaseTokensForInvoice; recordPurchaseAbandoned })
}

// SweepAllAbandonedPurchases runs the sweep for every tenant (store.Queries().ListTenants), logging failures.
func (s *Service) SweepAllAbandonedPurchases(ctx context.Context)
```

- [ ] **Step 7: Feed.** `kinds.go`: `"sale.purchased_online": major(CategorySales)`, `"sale.purchase_abandoned": minor(CategorySales)`. `feed.go`: `recordPurchase` (Guard; `feed.MemberAndName(ctx,q,&buyer,"A resident")`; `Event{Kind:"sale.purchased_online", ActorKind: feed.ActorResident, ActorUserID: id, ActorName: name, SubjectUserID: id, SubjectName: name, InvoiceID: res.InvoiceID, Summary: purchaseSentence(...), Link: invoice ? "/admin/invoices/"+id : "/admin/users/"+buyer, Detail: {saleId, totalCents, settlement}}`) and `recordPurchaseAbandoned` (system actor, `"X's online purchase of $12.00 was not paid and was voided."`, link the invoice).
- [ ] **Step 8:** `go test ./internal/sales/ -count=1` → PASS; `go build ./...`. Commit `feat(sales): online products, the online purchase and the abandoned-purchase sweep`.

---

### Task 5: `auth` — the purchase token middleware and the created flag

**Files:** `backend/internal/auth/service.go`, create `backend/internal/auth/purchase_token.go`, `backend/internal/auth/purchase_token_test.go`.

- [ ] **Step 1:** Rename the body of `GetOrCreateMembership` into `GetOrCreateMembershipCreated(ctx, tenantID, email, displayName) (uuid.UUID, bool, error)` (the `CreateMembership` branch sets `created = true`); `GetOrCreateMembership` calls it and drops the flag.
- [ ] **Step 2:** `purchase_token.go`:

```go
// PurchaseGrant is what a purchase token allows: to read and pay ONE invoice as its holder.
type PurchaseGrant struct { InvoiceID, HolderID uuid.UUID; Email string }
const PurchaseTokenHeader = "X-Purchase-Token"
func PurchaseGrantFrom(ctx context.Context) (PurchaseGrant, bool)

// RequireAuthOrPurchaseToken passes a signed-in person as RequireAuth does. Else it accepts
// a live purchase token in X-Purchase-Token (hashed, read under the request's tenant) and puts
// its grant in the context. Anything else → 401 ErrorResponse "This purchase expired. Start again."
func RequireAuthOrPurchaseToken(store *db.Store) func(http.Handler) http.Handler
```

Read with `store.WithTenantTx(ctx, tenant.ID, func(q) { q.GetPurchaseToken(ctx, HashToken(raw)) })`; `pgx.ErrNoRows` → 401; the 401 body is JSON `{"message":"This purchase expired. Start again."}` (`Content-Type: application/json`). No tenant in context → 401.

- [ ] **Step 3: Test** (`purchase_token_test.go`, DB-backed through `internal/testutil` like `service_test.go`): a token row inserted by hand → the middleware calls `next` with a grant carrying the holder's email; an expired row → 401; no header and no session → 401; a session (use `WithIdentity` on the request context directly) → passes with no grant.
- [ ] **Step 4:** PASS; commit `feat(auth): the purchase token grant`.

---

### Task 6: API handlers, routes, the notifier and the sweep wiring

**Files:** create `backend/internal/api/shop_handlers.go`; modify `checkout_handlers.go`, `invoice_handlers.go`, `sales_handlers.go`, `router.go`, `backend/internal/finance/service.go`, `backend/internal/finance/checkout.go`, `backend/cmd/server/main.go`, `backend/internal/api/map_e2e_test.go` (wire the notifier in `setupMapAPI` too).

- [ ] **Step 1: `invoiceHolder`** (in `checkout_handlers.go`):

```go
// invoiceHolder is who acts for an invoice on the holder payment routes: the signed-in member,
// or a purchase token's holder for the token's ONE invoice. ok is false for anyone else.
func invoiceHolder(ctx context.Context, invoiceID uuid.UUID) (holder uuid.UUID, email string, ok bool) {
    if id, has := auth.IdentityFrom(ctx); has && id.IsTenantMember() { return id.MembershipID, id.Email, true }
    if g, has := auth.PurchaseGrantFrom(ctx); has && g.InvoiceID == invoiceID { return g.HolderID, g.Email, true }
    return uuid.Nil, "", false
}
```

`StartInvoiceCheckout` and `GetInvoicePaymentOptions`: replace the identity check with `invoiceHolder(ctx, req.Id)`; a signed-in person who is not a member still 401s as before; a grant for another invoice → **404**. `GetCheckoutStatus`: a session → unchanged; else a grant → `CheckoutStatusFor(ctx, t.ID, g.HolderID, session)` and then `st.InvoiceID == nil || *st.InvoiceID != g.InvoiceID` → 404. `CancelCheckout`: a grant → `req.Body.InvoiceId == g.InvoiceID` else 404. `GetInvoice` (invoice_handlers.go): no identity → a grant for `req.Id` → `invoiceToAPI(inv, true, cards, false)`, else 401.
- [ ] **Step 2: Router.** Move the five routes out of the `RequireAuth` group into a new group right after it: `r.Group(func(r chi.Router){ r.Use(tenancy.RequireTenant, auth.RequireAuthOrPurchaseToken(store)); r.Get("/invoices/{id}", …); r.Get("/invoices/{id}/payment-options", …); r.With(noStore).Post("/invoices/{id}/checkout", …); r.Get("/checkout/status", …); r.Post("/checkout/cancel", …) })`. Add `"X-Purchase-Token"` to `AllowedHeaders`. Add to the public tenant group: `r.Get("/shop/products", si.ListShopProducts)` and `r.Post("/shop/purchases", si.CreatePurchase)`.
- [ ] **Step 3: Shop handlers** (`shop_handlers.go`): `ListShopProducts` (tenant → `s.sales.ListShopProducts`; `buyers` = `online_sale`). `CreatePurchase`:
  1. tenant from context; body nil → 400.
  2. Build `sales.PurchaseInput{Lines, Settlement}`; `cleanPurchase` runs inside the service, but the handler needs the email rule first: if a signed-in member → `Buyer = id.MembershipID, SignedIn = true` (a signed-in identity with NO membership here: `s.auth.GetOrCreateMembershipCreated(ctx, tid, id.Email, id.DisplayName)` → `NewAccount = created`, `SignedIn = true`); else `email` required (`mail.ParseAddress`, 400 `field: email` "Enter your email for the receipt."), settlement must be `pay_now` (400 `field: settlement` "Sign in to put a purchase on your account."), then the cheap line checks via an exported `sales.CheckPurchaseLines(lines)` (so a refused body mints nothing), THEN `GetOrCreateMembershipCreated(ctx, tid, email, "")` → `Buyer`, `NewAccount = created`, `SignedIn = false`.
  3. `s.sales.RecordOnlinePurchase` → `salesRefusal` → 400/409; else **201** `PurchaseResult` (`invoiceId`+`reference` when `InvoiceID != nil`; `purchaseToken`+`tokenExpiresAt` when `Token != ""`).
  4. For an ACCOUNT purchase, after the response is built: `s.apps.SendPurchaseEmail(ctx, tid, res.SaleID, hostFrom(ctx))` (best-effort, log).
- [ ] **Step 4: `GetMyAccount`** adds `AccountAllowed` and `LimitCents` from `q.GetMemberAccount` (extend `sales.Service.MyAccount`/`Account` with `Allowed bool`, `LimitCents *int`).
- [ ] **Step 5: Finance notifier.** `service.go`: field `onPurchasePaid func(ctx, tenantID, paymentID)` + `SetPurchaseNotifier`. `checkout.go` `SettleCheckout`: after the `recordPaymentCard` block (`if err == nil && settled != uuid.Nil { … }`), add `if s.onPurchasePaid != nil { s.onPurchasePaid(ctx, tid, settled) }` INSIDE that block (so it fires once, after the card read, for the flip only). `settled` is set on both the whole and the part path, so both fire.
- [ ] **Step 6: Wiring.** `main.go`: `financesvc.SetPurchaseNotifier(appsvc.SendPurchaseEmailForPayment)`; a goroutine like the bank-failure sweep: `salesSvc.SweepAllAbandonedPurchases(ctx)` once at start, then every 10 minutes (find how `sales.NewService` is created in main; `s.sales` exists on the Server, so the service is built there). `map_e2e_test.go` `setupMapAPI`: the same `SetPurchaseNotifier` line (find where `SetRefundNotifier` is wired there).
- [ ] **Step 7:** `go build ./... && go vet ./internal/api/`; `go test ./internal/api/ -run 'TestSalesE2E|TestCheckoutE2E|TestInvoicesE2E' -count=1 -timeout 1500s` → PASS (nothing existing moved). Commit `feat(api): the shop routes, the token-aware payment routes, the purchase notifier`.

---

### Task 7: The receipt email

**Files:** create `backend/internal/applications/purchase_email.go`, `purchase_email_test.go`.

- [ ] **Step 1: Failing test** for the pure copy:

```go
func TestPurchaseEmailLines(t *testing.T) {
    lines := []purchaseLine{{"Ice × 2 (bag @ $5.00)", 1000}}
    got := purchaseEmailLines("Provincetown", lines, 1000, "2026-0042", purchasePaid{Method: "card", Brand: "visa", Last4: "4242"})
    want := []string{"Your purchase at Provincetown.", "Ice × 2 (bag @ $5.00) — $10.00", "Total: $10.00.", "Paid by Visa •••• 4242.",
        "Show this email to the harbormaster's staff to collect your purchase.", "Invoice 2026-0042."}
    // also: Method "us_bank_account", Status "processing" → "Bank payment started; it clears in up to 4 business days."
    // Brand "" → "Paid by card." ; account (no payment) → "This is on your account. The harbormaster's office bills it later." and no invoice line
}
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Write:**
  - `type purchaseLine struct{ Description string; AmountCents int }`, `type purchasePaid struct{ Method, Brand, Last4, Status string }` (zero = on account).
  - `purchaseEmailLines(town string, lines []purchaseLine, total int, reference string, paid purchasePaid) []string` (pure; `billing.CardLabel` or the existing `cardLabel` helper used by `activity.go` for "Visa •••• 4242" — grep `func CardLabel`).
  - `SendPurchaseEmail(ctx, tid, saleID, host)`: the ACCOUNT receipt: `GetSale`? (add `GetSaleByID :one` to `sales.sql` in Task 2 if missing: `SELECT id, holder_user_id, settlement, total_cents, invoice_id FROM sales WHERE id=$1`) + `ListChargesForSale` + the holder email (`GetMemberAccount` has it) → subject "Your purchase on account at {Town}", button "View your account" → `/account/payments`; kind `purchase`; `memberUnclaimed` → the claim link + `track=false` (copy the `SendInvoice` branch).
  - `SendPurchaseEmailForPayment(ctx, tid, paymentID)`: `GetOnlineSaleForPayment` (no rows → return silently: not an online purchase, or not paid in full yet) + `ListChargesForSale` (non-void lines) → subject "Your purchase at {Town}", button "View your purchase" → `/invoices/{id}` (claim link when unclaimed), `emailMeta{Kind:"purchase", RecipientUserID, InvoiceID}`. Host: `s.tenantHost(ctx, tid)` (a webhook has none).
- [ ] **Step 4:** PASS; `go build ./...`. Commit `feat(applications): the purchase receipt email`.

---

### Task 8: The e2e walk-through and the feed coverage

**Files:** create `backend/internal/api/shop_e2e_test.go`; modify `activity_feed_e2e_test.go`.

- [ ] **Step 1: Write `TestShopE2E`** (setup as `TestSalesE2E`: `setupMapAPI`, admin login, `glCodeID`, products Ice `anyone` $5/bag and Flares `members` $20, Bait `off`; a connected Stripe account via the fake as `TestCheckoutE2E` does — copy its connect + `SetFlags` lines; `e.fakeStripe.SetPaymentCard`):
  1. `PUT /admin/products/{ice} {onlineSale:"anyone"}` round-trips; `{onlineSale:"later"}` → 400 field `onlineSale`. `GET /shop/products` (a fresh client, no login) lists Ice and Flares with `buyers`, not Bait, no `glCode` key in the JSON; an inactive product or one on `UNASSIGNED` is absent; the apex host → 404.
  2. **Member pays now:** Jane (registered) `POST /shop/purchases {lines:[{ice,2}], settlement:"pay_now"}` → 201 with `invoiceId`, `reference`, no `purchaseToken`; `sales.settlement='online'`, `sold_by_user_id IS NULL`; the invoice is open with one line "Ice × 2 (bag @ $5.00)"; `POST /invoices/{id}/checkout` → session; `postWebhook(completed(... "paid"))` → invoice paid; `e.mail.to("jane@x.test")` has ONE email with subject "Your purchase at Provincetown", body containing "Ice × 2", "$10.00", "Show this email", the reference; a second identical webhook sends no second email (`email_messages WHERE kind='purchase'` count stays 1); the feed has `sale.purchased_online` (major, resident, Jane) → use the `newest`/`check` helpers' pattern or a direct SQL read of `activity_feed`.
  3. **On account:** Jane not allowed → 409 field `settlement` with `NotAllowedMessage`; admin `PUT /admin/users/{jane}/account {allowed:true, limitCents:1500}`; `{lines:[{ice,2}], settlement:"account"}` → 201 (no invoice), `/me/account` shows `unbilledCents 1000`, `accountAllowed true`, `limitCents 1500`; ONE "on account" email at once; a second `{ice,2}` → 409 over the limit with `LimitMessage`.
  4. **Guest:** a fresh client (`ensureCSRF`, no login) posts with no email → 400 `email`; with `settlement:"account"` → 400 `settlement`; Flares → 400 `lines[0].productId` "sign in"; Ice with `email:"guest@x.test"` → 201 with `purchaseToken`; `users` has an unclaimed membership for the email; `person.account_created` in the feed; `GET /invoices/{id}` without the header → 401; with the header (add a `header(k,v)` option to the test client: a `hdr map[string]string` field applied in `get`/`post`) → 200; `payment-options` → 200; `checkout` → a session; the webhook → paid; the receipt email to the guest carries a claim link (`/set-password?token=`) and `email_messages.provider_message_id` tracking off (assert the mail's `Track == false`).
  5. **Token scope:** the token on Jane's invoice → 404; on `/invoices/mine` → 401; a wrong token → 401; `UPDATE purchase_tokens SET expires_at = now() - interval '1 minute'` → 401 with message "This purchase expired. Start again."
  6. **Sweep:** a new guest purchase; `UPDATE sales SET created_at = now() - interval '3 hours'`; `SweepAbandonedPurchases(ctx, tid, now)` via `e.srv`? The server has no public sales service; expose through `e.sales *sales.Service` on `mapEnv` (set in `setupMapAPI`). Returns 1; the invoice is void; the token row is gone; `sale.purchase_abandoned` in the feed (minor, system); a second run returns 0; a purchase with a pending checkout (start one, then age the sale) is skipped; Jane's account purchase is untouched.
  7. A GL-unusable product (set its code inactive by SQL) → 400 on the line.
- [ ] **Step 2:** Run → make it pass. **Step 3:** `activity_feed_e2e_test.go`: in the "rest of the catalog" part, add an online purchase (Jane, pay now) and the sweep (age it, run it) so both kinds are written; run `TestActivityFeedE2E`. **Step 4:** Commit `test(api): the shop walk-through and the feed kinds`.

---

### Task 9: Web — the token, the shared quantity list, the product form

**Files:** create `web/src/auth/purchaseToken.ts`, `web/src/sales/ProductQuantityList.tsx`; modify `web/src/auth/csrf.ts`, `web/src/sales/SellPage.tsx`, `web/src/sales/AdminProducts.tsx`, `web/src/sales/AdminProducts.test.tsx`.

- [ ] **Step 1: `purchaseToken.ts`:**

```ts
// A guest's key to pay ONE invoice (X-Purchase-Token). Kept for the bank sign-in round trip.
const KEY = "harbor.purchaseToken";
type Held = { token: string; invoiceId: string };
let held: Held | null = null;
export function setPurchaseToken(t: Held) { held = t; try { sessionStorage.setItem(KEY, JSON.stringify(t)); } catch {} }
export function getPurchaseToken(): Held | null { if (held) return held; try { const raw = sessionStorage.getItem(KEY); held = raw ? (JSON.parse(raw) as Held) : null; } catch { held = null; } return held; }
export function clearPurchaseToken() { held = null; try { sessionStorage.removeItem(KEY); } catch {} }
// tokenRoute says whether a path is one of the five holder payment routes the token may open.
export function tokenRoute(path: string): boolean { return /\/api\/v1\/(invoices\/[^/]+(\/payment-options|\/checkout)?|checkout\/(status|cancel))$/.test(path); }
```

`csrf.ts`: in `onRequest`, `const t = getPurchaseToken(); if (t && tokenRoute(url.pathname)) request.headers.set("X-Purchase-Token", t.token)`; in `onResponse`, skip `signalUnauthorized` when `getPurchaseToken() && tokenRoute(path)`. Unit-test `tokenRoute` (five true, `/invoices/mine` and `/me/account` false) in `web/src/auth/purchaseToken.test.ts`.
- [ ] **Step 2: `ProductQuantityList`:** move the `<ul aria-label="Products">` from `SellPage` into `ProductQuantityList({ products, qty, onChange(id, by), onSet(id, text), badField? })` with the same markup and aria labels (`Add Ice`, `One less Ice`, `One more Ice`, `Ice quantity`); `SellPage` renders it; `pnpm --filter web test -- --run src/sales/SellPage.test.tsx` stays green.
- [ ] **Step 3: `AdminProducts`:** `Draft.onlineSale: "off" | "members" | "anyone"` (default `off`); a `<select aria-label="Sell online">` with the three labels and the help text; sent as `onlineSale`; the list shows an **Online** badge when not `off`. Test: the select round-trips in the create body and the badge shows (`AdminProducts.test.tsx`).
- [ ] **Step 4:** tests + `tsc` green. Commit `feat(web): the purchase token header, the shared quantity list, Sell online on the product form`.

---

### Task 10: Web — the Products row, the basket, the purchase

**Files:** create `web/src/permitform/useShop.ts`, `useShop.test.ts`, `ShopSection.tsx`, `Shop.test.tsx`; modify `ApplyQuickForm.tsx`, `PermitChoice.tsx`, `web/src/invoice/InvoicePayPanel.tsx`, `web/src/pages/CheckoutReturn.tsx`, `web/src/auth/guards.tsx`, `web/src/App.tsx`, `web/src/pages/Harbor.test.tsx`.

- [ ] **Step 1: `useShop.ts`** (state + pure helpers): reads `GET /shop/products` once (`products: ShopProduct[] | null`); `qty`, `change`, `setQuantity` (the Sell rules, 0–999); `lines`, `totalCents`; `clear()`; `active = lines.length > 0 || picked`; `pick(id)` (sets qty 1 when 0 and marks the basket open); pure `purchaseBody(lines, settlement, email?)` → `PurchaseRequest`; pure `shopGap(lines, loggedIn, email)` → `"Choose at least one product."` / `"Enter your email."` / `null`. Unit tests for the pure parts.
- [ ] **Step 2: `PermitChoice`** gains `heading?: string` (a small "Permits" label above the radiogroup when set) and `afterTypes?: ReactNode` (rendered right after the radiogroup). No other change.
- [ ] **Step 3: `ShopSection.tsx`:** `ProductsRow({ shop, loggedIn, brand, onPick })` — the "Products" label + one chip per product (`role="radio"`, `aria-checked` when the basket is open, text `Ice · $5.00 / bag`; a `members` product for a visitor is `disabled` with `· Sign in to buy`). `Basket({ shop, brand, errorField, errorMessage })` — `ProductQuantityList` over `shop.products`, the total, and a line error. `PurchaseDone({ result, settlement })` — the green card for an account purchase (`role="status" aria-label="Purchase recorded"`: "Added to your account — $10.00.", "Show this to the harbormaster's staff. The office bills your account later.", "Buy something else").
- [ ] **Step 4: `ApplyQuickForm`:** add `const shop = useShop()`. Step 1: `<PermitChoice … heading={shop.products?.length ? "Permits" : undefined} afterTypes={shop.products?.length ? <ProductsRow …/> : null} />`; when `shop.active`: render `<Basket>` and NOT the permit's own fields — do that by calling `c.chooseType("")` in `onPick` (PermitChoice shows only the chips with no type) and `shop.clear()` inside a wrapper around `c.chooseType` used by the chips (pass `onChooseType` through? simpler: an effect `useEffect(() => { if (c.typeId) shop.clear(); }, [c.typeId])`). Step 2 "You" renders when `t || shop.active`; for the shop a member sees nothing extra (no `ProfileCapture`), a guest sees the email field. The footer when `shop.active`: when `loggedIn` read `GET /me/account` once (`accountAllowed`, `limitCents`, `unpaidCents`) → radios `Pay now` / `Put it on my account` + `accountLine(...)`; the button `Pay $10.00` / `Put $10.00 on my account`, disabled with `shopGap`. On submit: `POST /shop/purchases`; 400 with `field` starting `lines[` → `shop.reload()` + show the message under the basket; `email`/`settlement` errors → under their inputs / a flash; 409 → the message by the radios; 201 `account` → `PurchaseDone`; 201 `pay_now` → if `purchaseToken` → `setPurchaseToken({token, invoiceId})`; render `<InvoicePayPanel invoiceId={invoiceId} returnTo={location.pathname} purchase={{ reference }} onChanged={…} />` in place of the basket, with "Buy something else" under it (clears the token and the basket).
- [ ] **Step 5: `InvoicePayPanel`:** optional `purchase?: { reference: string }`; when set and the result outcome is `paid`/`processing`, the result notice adds two lines: "Show this to the harbormaster's staff." and `Reference {reference}`; on dismiss, `clearPurchaseToken()`.
- [ ] **Step 6: Guest return page.** `guards.tsx`: `RequireAuth` gains `allowPurchaseToken?: boolean` (passes when `getPurchaseToken()` is set); `App.tsx` uses it on `/checkout/return`. `CheckoutReturn`: when a token is held and `returnTo` is null, Done goes to `/` (the home page) and clears the token.
- [ ] **Step 7: Tests.** `Shop.test.tsx` (MSW: the Apply handlers from `Apply.test.tsx` + `GET /shop/products` [Ice anyone, Flares members] + `POST /shop/purchases` + `GET /me/account` + `GET /invoices/:id` + `GET /invoices/:id/payment-options`): (a) on `/apply` the "Products" row shows; picking Ice opens the basket; `+` makes the total `$10.00`; a signed-in member with `accountAllowed` sees both radios and `On account: $42.00 of $300.00`; "Put $10.00 on my account" posts `{settlement:"account"}` and shows "Purchase recorded". (b) "Pay $10.00" posts `pay_now` and the pay panel appears (`Balance due: $10.00`). (c) a visitor: Flares is disabled with "Sign in to buy"; the email is required; the POST carries `email`; the response token is sent as `X-Purchase-Token` on the following `GET /invoices/:id` (assert in the MSW handler). (d) a 400 on `lines[0].productId` shows the message and reads the products again. (e) picking a permit type clears the basket. `Harbor.test.tsx`: one case — the Products row renders in the side box. Keep `document.querySelectorAll("form form")` at 0 (convention #19).
- [ ] **Step 8:** `pnpm --filter web test -- --run` (whole suite) and `pnpm --filter web build` → green. Commit `feat(web): buy products from the home page and /apply`.

---

### Task 11: Docs

**Files:** `CLAUDE.md`, `docs/prod-launch-checklist.md` (one line: set a product online on staging and buy it as a guest).

- [ ] **Step 1:** Add a section **"Products sold online (built; migration 0088)"** after "Products and counter sales": the setting, the shop read, the purchase, the token and the five routes, the sweep, the receipt, the web, the tests. Note in "Auth" that `RequireAuthOrPurchaseToken` exists and what it opens. Add the two kinds to the feed section's list. Commit `docs: products sold online`.
- [ ] **Step 2:** Run the full gates: `cd backend && go test ./... -timeout 1500s`, `pnpm --filter web test -- --run`, `pnpm --filter web build`. Push `staging`.
