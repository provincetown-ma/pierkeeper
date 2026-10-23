# Products sold online (design)

Date: 2026-10-23. Status: approved.

## Why

A town sells ice, bait, a pump-out, a launch fee. Today only staff sell them, at the counter
(spec `2026-10-08-products-counter-sales-design.md`). A person on the harbor's website cannot
buy one. This design lets the harbormaster mark a product as sold online. The product then
shows on the home page, under the "What and where" step, beside the permits. A person buys it
there: a member pays now or puts it on their account; a guest pays now with only an email.

## Decisions

1. **One setting per product: `online_sale`** = `off` (default), `members` (a signed-in member
   may buy it), `anyone` (anyone with an email may buy it). A product shows online only when it
   is ALSO active with a usable GL code (the counter-sale rule, `billing.GLCodeUsable`).
2. **The purchase is recorded first, then paid.** A purchase is a sale, an open invoice and
   product lines, exactly like a counter sale settled "pay on the phone". The page then pays
   that invoice with the ONE pay panel every invoice uses (`InvoicePayPanel`: card or bank,
   fees, webhooks, refunds, reports all unchanged). There is no second money path.
3. **A guest pays through a purchase token.** The guest types an email and nothing else. The
   server mints an unclaimed account for that email (the anonymous-apply rule,
   `auth.GetOrCreateMembership`) and returns a short-lived token that lets the holder payment
   routes act for that ONE invoice. The token opens nothing else.
4. **A member may put a purchase on account** when the member may buy on account, within the
   limit, with the counter-sale rules and messages. A guest may only pay now.
5. **Several products in one purchase**, each with a quantity (1–999, at most 50 lines): one
   sale, one invoice, one payment.
6. **An online purchase nobody pays is voided after 2 hours** by a sweep, so "Money owed" never
   fills with abandoned ice. An on-account purchase is never swept.
7. **Pickup is the receipt.** After the payment the page says "Show this to the harbormaster's
   staff" with the invoice reference, and ONE email says the same. There is no "collected"
   state.
8. **Where:** the harbor map's side box (the home page) AND the `/apply` page, both through the
   shared `ApplyQuickForm`. Nowhere else.

## Data (migration 0088)

- **`products.online_sale`** `text NOT NULL DEFAULT 'off' CHECK (online_sale IN ('off',
  'members','anyone'))`.
- **`sales.settlement`** CHECK gains **`online`**: the person bought it themselves.
  `sold_by_user_id` is NULL on such a row. The `sales` row is written for an on-account online
  purchase too (settlement `account`, no seller), so "who sold it" is answered the same way
  everywhere: NULL = the customer.
- **`purchase_tokens`** (tenant-scoped, RLS ENABLE+FORCE, `tenant_isolation`): `id uuid PK,
  tenant_id, invoice_id NOT NULL → invoices ON DELETE CASCADE, holder_user_id NOT NULL,
  token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, created_at`; composite FK
  `(tenant_id, holder_user_id) → users (tenant_id, id)`. The raw token lives only in the
  response and the browser (convention #16; `auth.HashToken`). Index on `invoice_id`.
- Down: drop `purchase_tokens`; restore the `sales` CHECK (refuse while an `online` row
  exists); drop `products.online_sale`.

## Server

### The shop read

- **`GET /shop/products`** (`tenancy.RequireTenant`, sign-in optional; apex → 404) →
  `[ShopProduct {id, name, unit, priceCents, buyers: members|anyone}]`, in catalog order.
  Only active products with a usable GL code and `online_sale ≠ off`. Never a GL code. A
  visitor gets every online product (the web says "Sign in to buy" on a `members` one).
- **`GET /me/account`** (`MyAccount`) gains **`accountAllowed`** (bool) and **`limitCents`**
  (int, null = no limit), so the form can offer "Put it on my account" and show the limit.

### The purchase

**`POST /shop/purchases`** (`tenancy.RequireTenant`, sign-in optional) with
`PurchaseRequest {lines: [{productId, quantity}], settlement: pay_now | account, email?}` →
**201 `PurchaseResult {saleId, invoiceId?, reference?, totalCents, settlement, lines:
[{productId, description, quantity, amountCents}], purchaseToken?, tokenExpiresAt?}`**.
`invoiceId`/`reference` are set for `pay_now`; `purchaseToken` for a guest.

`sales.Service.RecordOnlinePurchase(ctx, tid, buyer, in)` runs ONE `WithTenantTx`. The
transaction core of `RecordSale` (lock the customer, price the lines `FOR SHARE`, the account
checks, the lines, the invoice, the `sales` row) is extracted into `recordSaleTx`, shared by
the counter sale and the online purchase; the two differ in the caller checks and in what
follows the commit.

Rules, each an `ErrorResponse` with its field:

- **Who buys.** A signed-in member buys as themselves (`buyer.MemberID`). A signed-in identity
  with no membership here is auto-joined (the apply rule). A visitor must give `email` (400
  `field: email` "Enter your email for the receipt."; `mail.ParseAddress`), is given an
  unclaimed membership by `auth.GetOrCreateMembership` (the handler resolves it BEFORE the tx,
  as apply does), and may only `pay_now` (400 `field: settlement` "Sign in to put a purchase on
  your account.").
- **What they buy.** Every line's product must be online for this buyer: `anyone`, or
  `members` for a signed-in member → else 400 `field: lines[i].productId` "Line 1: Ice is not
  sold online." (a guest on a `members` product: "Line 1: sign in to buy Ice."). The counter
  rules apply too (active, usable GL code, quantity 1–999, 1–50 lines, total > $0.00, total ≤
  int32).
- **On account** (`settlement: account`): `account_allowed`, else 409 `field: settlement`
  `NotAllowedMessage`; within the limit counting every owed `on_account` line, else 409
  `LimitMessage` (the same text staff see). The lines are written owed, `on_account`, no
  invoice; no `purchase_tokens` row; the `sales` row says `account`.
- **Pay now:** ONE invoice (`billing.CreateInvoiceTx`, memo "Online purchase") stays open. The
  `sales` row says `online`. A guest gets a token: 32 random bytes, base64url in the response,
  `HashToken` in the row, `expires_at = now() + 2 h`.
- A pending online checkout of the buyer (the `charges_no_active_checkout` trigger) → 409, as
  for a counter sale.

Audit: none in `admin_audit_log` (that log is for admin mutations). Feed (convention #21):
**`sale.purchased_online`** (`CategorySales`, major, actor resident): "Jane Doe bought Ice × 2
and Bait × 1 online ($12.00, to pay)" / "(… on account)"; link `/admin/invoices/{id}` when
there is an invoice, else `/admin/users/{id}`. Written inside the tx by `feed.RecordActing`
(a guest's actor is the new membership, named from the email).

### Paying without a sign-in

The five holder payment routes — `GET /invoices/{id}`, `GET /invoices/{id}/payment-options`,
`POST /invoices/{id}/checkout`, `GET /checkout/status`, `POST /checkout/cancel` — move from the
`RequireAuth` group to a group under **`auth.RequireAuthOrPurchaseToken`**:

- A signed-in session works as today.
- Else the request may carry **`X-Purchase-Token: <raw>`**. The middleware hashes it, reads the
  row (`GetPurchaseToken` by hash, `expires_at > now()`, RLS-scoped to the request's tenant) and
  puts a **`PurchaseGrant {InvoiceID, HolderID}`** in the context. No row, or expired → 401.
- Each of the five handlers resolves the holder through ONE helper, `invoiceHolder(ctx,
  invoiceID) (holderID, ok)`: a session → the session's member id; a grant → its holder ONLY
  when `invoiceID` equals the grant's invoice, else 404 (the no-leak rule). `GET
  /checkout/status` and `POST /checkout/cancel` resolve the invoice first (the status from the
  session's `checkout_invoice_id`; cancel from the body) and then apply the same rule.
- Nothing else accepts the header. `/invoices/mine`, `/me/*`, `/charges/mine` stay
  `RequireAuth`. CSRF: the token routes are unsafe methods; a guest has a session cookie from
  `scs` the moment they load the site, so `GET /auth/csrf` + `X-CSRF-Token` work unchanged.
- The token is single-invoice and expires in 2 hours. It is NOT consumed on use (the pay panel
  makes several calls). A paid invoice can still be read with it until it expires, which shows
  the result; it cannot be paid twice (nothing is owed).

### Abandoned purchases

`sales.Service.SweepAbandonedPurchases(ctx, tid, now)`, run by `cmd/server/main.go` every 10
minutes per tenant (the `SweepBankFailures` pattern) and once at start: every OPEN invoice of
an `online` sale created more than 2 hours ago, with no payment `succeeded` or `processing`,
and no pending checkout (`PaymentHasPendingCheckout`) → void its owed lines
(`billing.VoidChargeTx`, under `billing.RetryOnLockOrder`), sync the invoice to `void`, delete
its tokens. A purchase with a pending checkout is left alone; Stripe expires the session, the
webhook fails the attempt, and the next sweep voids it. Feed **`sale.purchase_abandoned`**
(minor, system): "Jane Doe's online purchase of $12.00 was not paid and was voided."
Idempotent: a second run finds nothing.

### The receipt

ONE new email kind, **`purchase`** (`applications.Service.SendPurchaseEmail(tid, saleID)`,
the tracked chokepoint; recorded with the invoice id when there is one):

- Subject "Your purchase at {Town}" ("Your purchase on account at {Town}" for account).
- Body: the lines ("Ice × 2 (bag @ $5.00) — $10.00"), the total, then "Paid by Visa ••••
  4242" / "Bank payment started; it clears in up to 4 business days." / "This is on your
  account. The harbormaster's office bills it later.", then **"Show this email to the
  harbormaster's staff to collect your purchase."** and the reference ("Invoice 2026-0042").
- Button "View your purchase" → `/invoices/{id}` (account: → `/account/payments`). A holder
  with no password gets "Set your password" (`ClaimLink`, `next` = that page) and the email is
  NOT tracked (the single-use-token rule), as the welcome email does.
- When: an account purchase → after the purchase commits. A pay-now purchase → when its
  payment flips to `succeeded` or `processing`, through a new **`finance.Service.
  SetPurchaseNotifier(fn(ctx, tenantID, paymentID))`**, called once after the settlement
  commit for a payment whose `checkout_invoice_id` belongs to an `online` sale (the refund
  notifier pattern: the flip is the trigger; a re-delivered webhook updates 0 rows and sends
  nothing). A cleared bank payment sends nothing again. Copy is pure (`purchaseEmailLines`).

### Pure helpers

`sales.OnlineBuyer(onlineSale, signedIn) bool`, the purchase request checks, the feed
sentence, `purchaseEmailLines`, and the sweep's "is abandoned" rule are pure and unit-tested.

## Web

- **Product form (`sales/AdminProducts.tsx`):** a **Sell online** select: "Not online" /
  "Signed-in members" / "Anyone with an email", saved with the product; the list shows an
  "Online" badge. Help text under it: "Shows on the harbor's home page and Apply page. Needs
  Active and a GL code."
- **`ApplyQuickForm` step 1 "What and where"** gains a `shop` section (the home page side box
  AND `/apply`): the permit-type chips get the label "Permits" and a **"Products"** row follows,
  one chip per online product ("Ice · $5.00 / bag"; a `members` product for a visitor is
  disabled with "Sign in to buy"). The row renders only when `GET /shop/products` returns
  something. Picking a product clears the permit choice (`c.chooseType("")`) and opens the
  **basket** in place of the permit fields: every online product with − / + and a quantity
  box (digits only, 0–999; the control is extracted from `SellPage` into
  `sales/ProductQuantityList.tsx` and shared), and a live total. Picking a permit type clears
  the basket. State lives in a new `permitform/useShop.ts` (pure parts tested: lines, total,
  the request body).
- **Step 2 "You":** a guest types an email (the same field the apply form has, reused); a
  signed-in member sees nothing extra.
- **Settlement and the button:** when the member's `GET /me/account` says `accountAllowed`,
  radios **Pay now** · **Put it on my account** with the line "On account: $42.00 of $300.00"
  (`accountLine`, shared with Sell). The button says what happens: "Pay $10.00" or "Put
  $10.00 on my account" (disabled with the gap in words: "Choose at least one product.",
  "Enter your email.").
- **After Pay:** `POST /shop/purchases` → the `InvoicePayPanel` opens in the box for that
  invoice (`token` prop for a guest; the api client sends `X-Purchase-Token` on the five
  routes when a token is set — `auth/purchaseToken.ts`, kept in `sessionStorage`
  `harbor.purchaseToken` with its invoice id for the bank sign-in round trip, cleared when the
  payment finishes or the result is dismissed). The panel's result for an online purchase
  reads "Paid ✓ $10.00" (or the bank-clearing words) + "Show this to the harbormaster's staff."
  + "Reference 2026-0042". `CheckoutReturn` accepts a guest holding a token (it reads the
  status with the header; `RequireAuth` is relaxed to "session or token" for that page).
- **After Put on account:** a green confirmation card: "Added to your account — $10.00. Show
  this to the harbormaster's staff. The office bills your account later." and "Buy something
  else".
- **Refusals:** a 400 on `lines[i].productId` reads the shop list again and names the line; a
  409 on `settlement` shows the server's message by the radios; a 401 on a token route reads
  "This purchase expired. Start again." and clears the basket.
- The resident Payments page and My account need no change: a paid purchase is an invoice;
  an account purchase is an unbilled line (already shown).

## Tests

- `db/migrate_online_products_test.go`: 0088 up (the CHECKs, RLS on `purchase_tokens`), down
  and its refusal.
- `sales/*_test.go`: the pure helpers.
- `api/shop_e2e_test.go`: the setting round-trips and only an active, GL-usable, online
  product is in `GET /shop/products` (apex 404); a member pays now → sale `online`, open
  invoice, checkout through the fake provider → paid → ONE `purchase` email with the lines
  and the reference, feed `sale.purchased_online`; the same member on account (allowed,
  refused, over the limit with the counter text) → unbilled lines + the email at once; a guest
  with an email → unclaimed membership + token → the five routes work with the header, pay →
  paid, the email carries a claim link and is untracked; the token is refused for another
  invoice (404), for `/invoices/mine` (401), after expiry (401), and a wrong token (401); a
  guest on a `members` product → 400; the sweep voids an unpaid purchase after 2 hours, skips
  one with a pending checkout and one on account, and is idempotent; a re-delivered webhook
  sends no second email; a GL-unusable product is not sold.
- The feed coverage test (`activity_feed_e2e_test.go`) covers both new kinds.
- Web: `permitform/Shop.test.tsx` (the Products row on the home page and on `/apply`, the
  basket, a guest's email, a member's account radios, Pay opens the panel with the token
  header, the confirmation, a 400 line error), `sales/AdminProducts.test.tsx` (the select),
  `pages/Harbor.test.tsx` (picking a product clears the permit).

## Out of scope

A "collected" state, stock counts, a Stripe-hosted guest checkout, texting the receipt,
products on the `/available` page.
