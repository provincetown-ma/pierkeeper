# Products and counter sales (design)

Date: 2026-10-08. Status: approved.

## Why

A town sells more than permits: ice at the fuel dock, bait, a pump-out, shower tokens, a
day-dock fee. Staff sell them at a counter. A customer pays on the spot, or the town puts it on
the customer's account and bills the account later (monthly, or once at the end of the season).

## Decisions

1. **Staff record every sale** (a dock hand on a phone or tablet). Customer self-service is a
   later option.
2. **Two ways to settle a sale:** pay now (cash or check recorded by staff, OR the customer pays
   on their phone through the emailed invoice, the existing "Pay online now" flow), or put it on
   account. No card reader.
3. **Only approved customers may buy on account**, each with an optional limit of unpaid account
   purchases.
4. **The catalog is general:** any product sold by the unit. No stock counts, no sales tax.
5. **Billing the account** creates ONE invoice per customer for every unbilled purchase up to a
   cut-off date. It may run any time; a second run finds nothing new.
6. **A new permission `sales.record`** ("Record counter sales") gates selling. Account settings
   need an admin.
7. **Every product needs a usable GL code to be active** (the existing `billing.GLCodeUsable`
   rule), and GL codes stay out of resident reads.

## Data (migration 0082)

- **`products`** (tenant-scoped, RLS ENABLE+FORCE, `tenant_isolation`): `id, tenant_id, name
  (≤ 100), unit (≤ 30, e.g. "bag"; default "each"), price_cents int CHECK ≥ 0, gl_code_id
  NOT NULL → gl_codes, active bool DEFAULT true, position int, created_at, updated_at`;
  `UNIQUE(tenant_id, lower(name))`.
- **`charges`**: kind CHECK gains **`product`**; new nullable columns **`product_id`** (→
  products, ON DELETE RESTRICT), **`quantity`** int (≥ 1), **`unit_price_cents`** int,
  **`sale_id`** uuid, **`on_account`** bool NOT NULL DEFAULT false, **`sold_by_user_id`** (→
  users, nullable). A product line's `amount_cents = quantity × unit_price_cents`; its
  `description` snapshots "Ice × 2 (bag @ $5.00)"; its `gl_code` snapshots the product's code
  text (the existing rule). Index `(tenant_id, holder_user_id) WHERE on_account AND invoice_id IS
  NULL AND status = 'owed'` for the unbilled-account read.
- **`users`** (the membership): **`account_allowed`** bool NOT NULL DEFAULT false,
  **`account_limit_cents`** int NULL (NULL = no limit; CHECK ≥ 0).
- **`sales`** (tenant-scoped, RLS): `id, tenant_id, holder_user_id, sold_by_user_id,
  settlement ('account'|'paid'|'pay_on_phone'), method (cash|check|NULL), reference, invoice_id
  NULL, total_cents, created_at` — one row per counter sale, the record the audit and the result
  screen read.
- Permission catalog: add `sales.record`; the migration grants it to every existing admin
  membership (like 0078 did for `messages.send`). A super-admin-created admin gets all
  permissions (existing rule).
- Down: drop sales, the new charge columns (refuse if any `product` charge exists), the user
  columns, products; restore the kind CHECK.

## Server (`internal/sales` + extensions)

- **Products** (`ListProducts`, `CreateProduct`, `UpdateProduct`; no delete once sold —
  deactivate; delete allowed only when no charge references it → else 409). Active requires a
  usable GL code → 400 field `glCodeId` "Choose a GL code before making this product active."
  Price ≥ 0, name required and unique (409 field `name`). Audit `product.create|update|delete`.
  The GL-deactivation guard (finance) also refuses while an ACTIVE product uses the code: "Used
  by Ice. Give it another GL code first." (extend `checkCanDeactivate`). GL usage counts include
  products.
- **Record a sale** `POST /admin/sales` (permission `sales.record`) `{customerUserId,
  lines: [{productId, quantity}] (1–50 lines, quantity 1–999), settlement:
  account|paid|pay_on_phone, method?: cash|check, reference?, note?}` → `SaleResult {saleId,
  totalCents, settlement, invoiceId?, payment?: recorded|failed, message?}`. One `WithTenantTx`:
  - lock the customer's membership row (`FOR UPDATE`) to serialize limit checks;
  - every product active and GL-usable (else 400 field `lines[i].productId`);
  - **account:** the customer must have `account_allowed` (else 409 field `settlement` "Jane Doe
    cannot buy on account. Ask an admin to allow it, or take payment now."); with a limit, the
    current unpaid account total + this sale must not exceed it (else 409 "Jane Doe's account is
    at $280.00 of $300.00. This sale would make it $310.00."). Unpaid account total = owed
    `product` charges with `on_account` (billed or not). Lines are created owed, `on_account`,
    no invoice.
  - **paid:** create one invoice (`CreateInvoiceTx`) with the lines, then
    `RecordInvoicePayment` (cash|check + reference). `method` required (400 field `method`).
  - **pay_on_phone:** create the invoice and leave it open; after commit email it
    (`SendInvoice`, with the note); the web watches it.
  - write the `sales` row and an `admin_audit_log` row `sale.record`.
- **Void an unbilled account line** `POST /admin/charges/{id}/void` already exists; it must work
  for an unbilled product line (no invoice) and audit `sale.void_line`. A billed line follows the
  invoice rules.
- **Account settings** `PUT /admin/users/{id}/account {allowed, limitCents?}` (admin) → audit
  `member.account`. `GET /admin/users/{id}/account` → `{allowed, limitCents, unbilledCents,
  unbilledCount, unpaidCents, lines: [unbilled lines]}`.
- **Bill account purchases** `POST /admin/sales/bill-accounts {throughDate?, note?}` (admin) →
  `{invoices, customers, totalCents}`. One tx: every unbilled owed `on_account` product line with
  `created_at < throughDate+1 day` (tenant time zone not needed: the date is the UTC day the
  admin's browser sends as an ISO date; document it), grouped by holder → one invoice per
  holder (`CreateInvoiceTx`), lines attached. After commit, email each (`SendInvoice` with the
  note; best-effort). Audit `sale.bill_accounts`. A second run with nothing unbilled → zeros.
- **Resident read** `GET /me/account` → `{unbilledCents, unbilledCount, lines: [{description,
  amountCents, createdAt}]}` (no GL code).
- Charges and invoice reads already carry product lines; `Charge.kind` enum gains `product`.
  Accounting reports pick them up through the GL code snapshot.

## Web

- **Setup → Products** (`/admin/products`, "Products"): list + inline create/edit (name, unit,
  price, GL code via `GLCodeSelect`, Active with the "Choose a GL code first." rule), delete when
  unused. Convention #18 (SaveButton / collapse on create).
- **Work → Sell** (`/admin/sell`, "Sell", first in the Work group beside Issue a permit; gated by
  `sales.record` via `RequirePermission` and the nav item's `permission`; a "+ Sell" button in
  the admin bar next to "+ Issue a permit"): customer search (reuse Issue a permit's customer
  picker component; extract it if it is inline), product buttons with − / + quantity and a live
  total, the customer's account line ("On account: $42.00 of $300.00" or "Cannot buy on
  account"), settlement choice (Put on account — disabled with the reason when not allowed;
  Paid now · Cash/Check + reference; Pay on your phone), and a button that says what happens.
  Result panel: "Put $10.00 on Jane Doe's account" / "Paid · $10.00 cash" / the invoice watcher
  for pay-on-phone (reuse `InvoiceWatch`), plus "Another sale for Jane" / "New customer".
- **Admin person page:** an **Account** section (admin mode): the switch, the limit, unbilled
  purchases with Void per line, unpaid total; plus a "Sell" button (`/admin/sell?customer=`).
- **Payments tab:** "Bill account purchases" panel (through date, note, a preview count from the
  account reads is optional — a confirm step that says "This creates N invoices"; N comes from
  a dry-run flag `?dryRun=true` on the same endpoint).
- **Resident My account:** "On account: $42.00 · 3 purchases" with the lines.
- Every page `usePageTitle`; routeTable entries; nav in `navLinks.ts`.

## Tests

- Migration 0082 up/down (RLS on products/sales, CHECKs, the permission grant).
- e2e: product CRUD + GL rule + unique name + delete-in-use 409; GL deactivation refused by an
  active product; sale on account (allowed, refused when not allowed, refused over the limit,
  limit counts billed-unpaid lines); paid cash/check → paid invoice; pay_on_phone → open invoice +
  invoice email; permission gating (`sales.record`); void an unbilled line; bill accounts → one
  invoice per customer with all lines, emails sent, second run zero, dry run counts; resident
  `/me/account`; no GL code in resident reads; audit rows.
- Web: products page, sell page (all three settlements, account refusal message, permission
  hidden), person account section, bill-accounts panel, resident account line.
