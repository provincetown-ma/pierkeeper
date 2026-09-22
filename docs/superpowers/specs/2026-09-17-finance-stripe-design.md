> Implementation update (2026-09-22): Billing is new and uses stripe-go v86.4.2 /
> API 2026-08-26.dahlia. Accounts v2 handles merchants; embedded Account Sessions
> handle onboarding. Invoice checkout uses Checkout Sessions with `ui_mode=elements`
> and the Payment Element inside Harbor Master. Hosted-page and Account Link designs
> below are superseded. Secrets remain transient; retries retrieve the existing session.

# Finance module — Stripe payments, invoices, GL reporting (design)

**Date:** 2026-09-17
**Status:** Approved design; Accounts v2 amendment applied 2026-09-22
**Scope:** Online payment collection (Stripe Connect passthrough), emailed invoices,
GL-code finance setup, multi-item cart with per-line GL reporting, instant-purchase
permit types, refunds, and money earned/owed reports.

## Context — what already exists

The offline charges ledger (Slice 3, migration 0027, `internal/billing`) is the
foundation and stays the atomic money ledger:

- `charges` (tenant-scoped, RLS): kind (`permit_fee`/`waitlist_fee`), `amount_cents`,
  **snapshotted `gl_code` text**, status (`owed`/`paid`/`void`), offline
  `record-payment` (cash/check/other) + void, `recorded_by` audit.
- Charges are raised by the lifecycle: grant (permit fee), renewal, waitlist join;
  revoke voids still-owed charges.
- GL codes today are free text on `permit_types.gl_code`, snapshotted onto charges.
- Boater sees charges + balance; HM has the console Payments tab.
- Reusable infrastructure this design leans on: Postmark + `internal/email` branded
  rendering, the email open/click tracking audit (migration 0057), the
  webhook-at-apex pattern (`/api/v1/webhooks/postmark`), per-tenant reference
  numbering (`application_number`), and the permit "pending number" machinery.

Not built before this design: invoices, online payment, cart, GL registry, reports.

## Decisions (from brainstorming)

1. **Stripe Connect from day one.** The platform Stripe account is a pure
   passthrough; each municipality onboards as an **Accounts v2 merchant with full
   Stripe Dashboard access** and
   revenue settles directly to its own bank. Zero application fee (software billed
   separately). Provincetown is the first connected account.
2. **Direct charges** on the connected account (not destination charges): the
   municipality is the merchant of record for its government fees — its name on the
   card statement, it pays the Stripe processing fee, disputes/1099-K land on it.
   The platform never holds funds.
3. **Hosted Stripe Checkout** for the payment UI: server creates a Checkout Session
   whose line items mirror the charges, redirects the boater, webhook marks paid.
   Minimal PCI scope (SAQ-A); no publishable key or client-side Stripe code needed.
4. **Invoices are our own entity** (numbered per tenant, line items with GL codes),
   auto-generated when charges arise, emailed via Postmark with tracking + a pay
   link. Stripe is used only for card collection — the invoice/GL source of truth is
   our DB. (Stripe Invoicing rejected: Stripe-branded email, no open/click audit,
   data outside our ledger, offline payments would need manual reconciliation.)
5. **Instant purchase is a per-permit-type HM setting**: "Requires harbormaster
   approval" (default, today's behavior) vs "Instant purchase" (cart → pay → permit
   auto-issued). Moorings can never be instant (they need spatial placement).
6. **Convenience fee is a per-municipality setting**: absorb, or pass through to the
   payer as an extra checkout line item with a configurable formula (default
   2.9% + $0.30) and its own GL code.
7. **GL codes are a strict registry** with a **find-or-create combobox** everywhere
   a code is picked (permit types, convenience fee, manual invoice lines): every
   reference is a registry entry, so reports never fracture on typos, but creating a
   new code never requires a detour to the setup page.
8. **Reports**: on-screen + CSV export — GL summary, transaction detail (one row per
   line item, split payments broken out), money owed/aging. **Cash basis** (grouped
   by paid/refund date) because that is what reconciles against bank deposits.
   Accounting-system-specific export formats (MUNIS etc.) are future work against a
   real spec from a treasurer.
9. **The Harbor Master refund action is whole-payment.** Card payments refund for real
   through Stripe's v1 Refunds API (money returns to the boater's card); offline payments
   get a record-keeping "mark refunded". Refunds appear in reports as negative lines under
   the same GL codes. The app does not initiate partial refunds, but it safely records
   dashboard-initiated partial components and changes the ledger only when their successful
   cumulative amount covers the whole payment.
10. **Purchase requires an account.** Anyone can browse, fill an instant-purchase
    form, and build a cart anonymously (seamless start), but checkout begins with
    log in / create account. Account creation is an inline email + password
    sign-up at checkout — the platform's **first self-registration surface**
    (creates a normal global identity + tenant membership via the existing
    auto-join machinery; an email that already has an identity is prompted to log
    in or reset instead). A brand-new email registers **without inbox
    verification** — deliberately the same stance as today's seamless apply; the
    existing verify/claim machinery applies afterward. The approval-based apply
    flow keeps its existing anonymous seamless-apply behavior — only *purchase*
    requires auth.

## Architecture

- **`internal/finance`** — new Go package: GL registry, finance settings, invoices,
  payments, checkout orchestration, refunds, reports. It composes with
  `internal/billing` (charges) and `internal/applications` (grant machinery) the way
  `billing` composes today; lifecycle hooks that raise charges gain "and wrap them in
  an invoice".
- **`PaymentProvider` interface** (as the roadmap planned): `CreateAccount`,
  `CreateAccountLink`, `GetAccount`, `CreateCheckoutSession`,
  `ExpireCheckoutSession` (the cancel-return teardown), `CreateRefund`.
  Implementations: `StripeProvider` (stripe-go v86.4.2) and a `FakeProvider`
  for all automated tests. No test ever calls Stripe.
- **Config:** `STRIPE_SECRET_KEY` (accepts `sk_` or restricted `rk_` keys) +
  `STRIPE_WEBHOOK_SECRET` + `STRIPE_V2_WEBHOOK_SECRET`. Unset API key → online payments disabled gracefully (Finances page
  shows "not configured"; invoices send without a pay-online button; everything
  offline still works). Mirrors the Postmark LogMailer pattern. Each environment's
  values live in its Railway variables and are verified separately by the launch
  checklist; local sandbox keys go in local env, never git.
  The restricted key needs: Accounts v2 (read/write), Account Links v2 (write),
  Checkout Sessions (write), Refunds (write).
- **Webhooks:** `POST /api/v1/webhooks/stripe`, hand-mounted at the `/api/v1` top
  level like the Postmark one (host-agnostic, CSRF-exempt via the `/webhooks/`
  prefix). Signature-verified with `STRIPE_WEBHOOK_SECRET` (401 on bad signature;
  503 when unconfigured — never accepts unauthenticated writes). Resolves the tenant
  from the event's connected-account id via the non-RLS `tenant_stripe_accounts`.
  Handles `checkout.session.completed`, `checkout.session.expired`,
  `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
  `refund.created`, `refund.updated`, `refund.failed`, and `charge.refunded`. Refund
  objects are authoritative; the charge snapshot is only compatibility input and never
  invents successful coverage when it lacks refund identities. Handlers are idempotent
  and order-independent; 200-acks understood, well-formed events.
  The endpoint must be configured in Stripe to listen to **events on Connected
  accounts** (direct charges emit events on the connected account, not the platform).
  Accounts v2 lifecycle is a separate **Your account / thin payload** destination at
  `POST /api/v1/webhooks/stripe-v2`, verified with `STRIPE_V2_WEBHOOK_SECRET`; capability,
  requirements, update, and closure notifications refresh an include-complete Account v2
  snapshot.

## Data model (new migrations)

All tenant-scoped tables get RLS `ENABLE` + `FORCE` + the `tenant_isolation` policy.

- **`gl_codes`** (tenant-scoped): `id, tenant_id, code text NOT NULL,
  description text NOT NULL DEFAULT '', active bool NOT NULL DEFAULT true,
  created_at`, `UNIQUE(tenant_id, code)`. Migration seeds one row per distinct
  existing `permit_types.gl_code` value per tenant (and any charge-only codes).
- **`permit_types.gl_code_id`** uuid NOT NULL FK → `gl_codes`, backfilled from the
  text column; the free-text `gl_code` column is then dropped. The **snapshot rule
  is unchanged**: charges/invoice lines copy the code text at creation (stable
  history); renaming a registry code affects only future charges.
- **`permit_types.instant_purchase`** bool NOT NULL DEFAULT false. Server rejects
  `true` for `spatial_mode='mooring'` (400).
- **`finance_settings`** (tenant-scoped, one row per tenant):
  `convenience_fee_mode` (`absorb`|`pass_through`, default `absorb`),
  `convenience_fee_percent_bp int` (default 290), `convenience_fee_fixed_cents int`
  (default 30), `convenience_fee_gl_code_id` (nullable FK; required when mode is
  `pass_through` — enforced at save).
- **`tenant_stripe_accounts`** (**non-RLS platform table**, mirrors
  `tenant_domains`): `tenant_id PK/FK, stripe_account_id text UNIQUE,
  card_payments_status, payouts_status, requirements_due,
  future_requirements_due, closed, updated_at`. Non-RLS because the
  webhook resolves account → tenant before any tenant context exists.
- **`tenant_stripe_account_creation_intents`** (**tenant-scoped, RLS-forced recovery
  table**): one row per tenant freezes the municipality display name and contact email
  before an Accounts v2 create call. It survives a lost provider response so retrying the
  stable idempotency key sends identical parameters, then is removed once the account
  mapping commits. Database access uses short `WithTenantTx` scopes around the local work,
  never around the Stripe call. If an unresolved intent reaches 30 days, creation fails
  closed for operator reconciliation rather than risk reusing an expired API v2
  idempotency key and creating a duplicate account.
- **`invoices`** (tenant-scoped): `id, tenant_id, invoice_number int NOT NULL`
  (per-tenant monotonic via MAX+1 in-tx, `UNIQUE(tenant_id, invoice_number)` as the
  race backstop — the `application_number` pattern; displayed `2026-0042` via the
  shared reference helper), `holder_user_id NOT NULL`, `status`
  (`open`|`paid`|`void`|`refunded`), `memo text`, `created_by_user_id` (nullable —
  NULL = system-generated, set = the admin who created a manual invoice),
  `issued_at, paid_at, created_at`. Total = SUM over its charges (derived, not
  stored).
- **`payments`** (tenant-scoped): `id, tenant_id, holder_user_id, amount_cents,
  method` (`card`|`cash`|`check`|`other`), `status`
  (`pending`|`succeeded`|`failed`|`refunded`), `stripe_checkout_session_id` (unique
  when present), `stripe_payment_intent_id`, `reference text` (check #, etc.),
  `recorded_by` (admin, for offline), `refunded_by` (admin), `created_at,
  succeeded_at, refunded_at`. One payment settles N charges.
- **`payment_refunds`** (tenant-scoped, RLS forced): one durable row per Stripe refund
  component/attempt with `payment_id`, immutable `stripe_refund_id`, `amount_cents`,
  `currency`, lifecycle `status`, `source` (`admin|dashboard`), `requested_by`, and
  timestamps. An admin attempt commits before the Stripe call and its UUID is the v1
  idempotency key. Only one unresolved admin attempt may exist per payment, while any
  number of dashboard components may be recorded for cumulative coverage.
- **`charges` changes:** add nullable `invoice_id` FK, nullable `payment_id` FK,
  `refunded_at`; widen `kind` CHECK (+`convenience_fee`, +`manual`); widen `status`
  CHECK (+`refunded`). Existing rows and the existing per-charge offline flow keep
  working. Migration also **backfills invoices**: each existing un-invoiced `owed`
  charge gets wrapped (grouped per holder) so pre-existing balances are payable
  online; paid/void history stays un-invoiced.
- **`permit_applications.status`** gains `pending_payment` (CHECK widened; the down
  migration rewrites orphaned `pending_payment` rows to `withdrawn` before
  narrowing — the 0026/0037 pattern).

## Flows

### Connect onboarding (Finances setup page)

Tenant admin → `/admin/finances` → "Connect bank account" → server idempotently creates
an Accounts v2 merchant (US, municipality name/admin email, merchant card payments,
full Dashboard, Stripe fee/loss responsibility) + a v2 Account Link → redirect to
Stripe-hosted onboarding → return URL back to the page. Capability and relevant
municipality-action requirement state refresh on page load and from v2 thin events.
An expired or previously used Account Link returns to an authenticated refresh route that
creates a replacement link and redirects automatically. The Accounts v2 cutover is
greenfield-only: migration 0065 refuses a pre-existing v1 account mapping because the
required dashboard and fee/loss responsibilities are immutable. Creation freezes mutable
name/email fields in a durable intent before calling Stripe, so a lost response can be
retried with the same key and parameters even after tenant/admin edits.
Checkout is unavailable until both card payments and payouts are active. Readiness is
separate from that hard gate so a grace-period requirement can request action while
payments remain active. Each town's admin connects its own bank; super-admins never
handle another town's banking.

### Invoice lifecycle

- **Auto-generation:** every lifecycle event that raises charges wraps them in an
  invoice — grant, renewal, waitlist fee. One event → one invoice → emailed.
  **Exception — checkout-created invoices are never emailed:** an invoice created
  by `POST /checkout` (instant-purchase items) documents a purchase being paid in
  that same session; emailing it would double-message the boater (they get the
  granted/receipt flow instead). Invoice email is only for charges raised outside
  an active checkout.
- **Manual invoices:** HM picks the boater, adds lines (description · amount · GL
  code via find-or-create combobox), optional memo → issue + email. Lines are
  `kind='manual'` charges, so they flow into reports like everything else.
- **Email:** branded via `internal/email`, `Track:true`, recorded as
  `email_messages` kind `invoice` → the HM gets the Sent→Delivered→Opened→Clicked
  audit timeline. Body: invoice number, lines, total, "View & pay invoice" CTA →
  `/invoices/{id}`, pay-by-mail instructions. HM can resend.
- **Boater invoice page** (`/invoices/:id`): the invoice document (branding, number,
  date, lines, total, status) + **Pay online** (when owed and the town's Stripe is
  enabled) + mail-a-check instructions. Owner-or-admin scoped; anything else → 404
  (no leak — the permit-show rule).
- **Void:** voids the invoice's still-owed charges; paid lines can't be voided
  (refund instead).
- **Offline settlement moves to invoice level:** HM "record payment" on an invoice
  creates a `payments` row (cash/check/other + reference) and marks all its owed
  charges paid. The existing per-charge record-payment endpoint stays (now also
  creating a single-charge payment row).

### Cart + checkout

- **Cart (web):** `CartProvider`, localStorage-persisted per origin, nav badge. Two
  item kinds: **instant-purchase permits** (the Apply form for an instant type ends
  in "Add to cart"; fields/spot/profile validated at add time) and **balance items**
  (an "Add to payment" affordance on owed invoices). Cart-building is
  anonymous-friendly — a visitor fills an instant type's form and adds it without
  an account (required-to-submit fields validated at add time) — but the checkout
  page gates on **log in / create account** (decision 10; the cart lives in
  localStorage, so it survives the detour). Once signed in, checkout surfaces any
  missing **approve-gate** items (required-to-approve profile fields, document
  uploads) to complete before payment — the permit-show "outstanding
  requirements" pattern. Balance items always belong to the signed-in account.
- **`POST /checkout`** (`RequireTenant`+`RequireAuth`, one tenant tx):
  re-validate everything — including that **every balance item belongs to the
  signed-in holder** (a per-origin localStorage cart can carry items added under
  a different login on the same browser; non-owned items → 400 listing them, so
  the web can drop them from the cart). Each instant item
  becomes a real application in **`pending_payment`** status — full submit-side
  validation plus the **approve gate** (required-to-approve fields/documents,
  profile completeness) enforced *now*, so the later auto-grant cannot fail — which
  **reserves capacity/its spot** for the session window; raises its owed permit-fee
  charge + auto-invoice. Compute the convenience-fee line if `pass_through`
  (fee = round(subtotal × percent_bp / 10000) + fixed_cents, pure + unit-tested;
  raised as a `convenience_fee` charge at success time, snapshotting the fee GL
  code). Create a `pending` `payments` row, then the Stripe Checkout Session **on
  the connected account** with line items mirroring each charge (+ fee), success/
  cancel URLs, and our payment id in metadata. Return the redirect URL.
- **Capacity guard:** `pending_payment` applications count as holding their spot /
  a capacity slot for the duration of the session (the instant-purchase
  availability checks include them), closing the double-sell window. Sessions
  expire (Stripe default 30 min).
- **`checkout.session.completed`:** payment → `succeeded`; covered charges → `paid`
  (method `card`, reference = the payment intent id); their invoices → `paid`; each
  `pending_payment` application auto-grants with a **system actor** — permit minted
  with an empty permit number, flowing into the existing pending-number machinery
  (HM email + badge, assign-number endpoint). New state-machine transitions:
  `pending_payment → granted | withdrawn` only.
- **Teardown (`checkout.session.expired` or cancel):** payment → `failed`; pending
  applications → `withdrawn` (system actor); their charges voided;
  **checkout-created invoices → `void`** (pre-existing invoices behind balance
  items stay `open` — they were owed before and still are); spot/capacity
  released. Stripe emits **no webhook on the cancel URL** — the session would hold
  its reservation until the ~30-min expiry — so the cancel return page calls a
  teardown endpoint that expires the session via the Stripe API server-side; the
  `checkout.session.expired` webhook is the idempotent backstop for abandoned
  tabs. The cart itself is untouched client-side, so the boater can retry.
- **Success page:** the return URL carries the Checkout Session id. The page
  polls `GET /checkout/status?session=…` (holder-scoped — every buyer is signed
  in, decision 10), shows "processing" until `succeeded`, then clears the cart
  and links the receipts/permits.

### Refunds

- HM Refund button on a paid payment/invoice. **Refund scope is the whole
  payment**: one payment may have settled charges across
  several invoices, so the confirm dialog lists every invoice/charge it covers
  before the HM commits. Card: first commit a pending `payment_refunds` row, then call
  `CreateRefund` on the connected account with the payment's explicit full amount and the
  attempt UUID as its stable idempotency key. A definitive Stripe rejection marks the
  attempt failed and permits a fresh retry; an ambiguous response remains resumable with
  the same key and fails closed for operator reconciliation after the v1 24-hour replay
  window. Signed `refund.created`/`updated`/`failed` snapshots drive state. Successful
  component amounts are summed, so dashboard partials do not flip the ledger until their
  cumulative coverage reaches the whole payment; later failure/cancellation re-derives
  coverage and restores the ledger only when it falls below full. Every affected invoice
  status is re-derived from its lines. Offline: "Mark refunded" (record-keeping; the HM
  returns the money by check). `refunded_by` audits the actor. Refunding a payment **never
  revokes an auto-granted permit** — revoke stays the separate, explicit HM action.

### Reports

A Reports section on `/admin/finances`, each report with a from/to date-range
picker, on-screen table + "Download CSV" (streamed `encoding/csv`, same query):

1. **GL summary** — per GL code (code + registry description): collected, refunded,
   net for the period. Cash basis.
2. **Transaction detail** — one row per charge line: paid/refund date · buyer
   (holder name/email) · description (product) · kind · amount (negative for
   refunds) · invoice # · GL code · method · payment id/reference. A three-item
   card payment = three rows sharing one payment id.
3. **Money owed** — current outstanding: holder · invoice # · description · amount
   · days outstanding, with per-holder totals (as-of-now, no date range).

## Endpoints (summary)

- Admin (`RequireAdmin`): `GET/POST /admin/gl-codes`, `PUT /admin/gl-codes/{id}`;
  `GET/PUT /admin/finance-settings`; `POST /admin/finance/connect` (returns the
  Account Link URL), `GET /admin/finance/status`; `GET/POST /admin/invoices`,
  `POST /admin/invoices/{id}/{resend,void,record-payment}`;
  `POST /admin/payments/{id}/refund`;
  `GET /admin/reports/{gl-summary,transactions,owed}` (`?from&to&format=csv`).
- Boater (`RequireTenant`+`RequireAuth`): `GET /invoices/mine`,
  `GET /invoices/{id}` (owner-or-admin), `POST /checkout`,
  `GET /checkout/status?session=…` and `POST /checkout/cancel` (both
  holder-scoped — purchase requires an account, decision 10; the checkout page
  offers inline account creation, a new auth endpoint of the register-or-login
  shape whose exact form the slice-3 plan settles).
- Webhook: `POST /api/v1/webhooks/stripe` (top-level, signature-guarded).
- `PermitTypeInput`/`PermitType` gain `instantPurchase` + `glCodeId` (replacing
  free-text `glCode` on input; reads carry both id and resolved code text).

OpenAPI-first as always: spec change → `make generate` → both ends.

## Web

- **`/admin/finances`** ("Finances", admin overlay nav entry): Stripe connection
  status/CTA · GL registry (list, add/edit, active toggle) · convenience fee form ·
  Reports section.
- **`GLCodeSelect`** shared find-or-create combobox (registry search + inline
  create), used by the Finances page, the permit-type builder (replacing the
  free-text GL input), and manual invoice lines.
- **Permit-type builder:** "How it's issued" — Requires approval (default) vs
  Instant purchase (hidden for the mooring type; flagged as ineffective until the
  type has a price and the town's Stripe is connected).
- **Cart + `/checkout` page** (review items, fee line, total, Pay button) +
  `/checkout/success`; the cancel URL returns to `/checkout`. For a signed-out
  visitor the page shows the log-in / create-account step (inline email +
  password sign-up) before the order review; missing approve-gate items render
  as an inline complete-before-paying section.
- **`/invoices/:id`** boater invoice page; the balance section on "My permits &
  applications" links each charge to its invoice.
- **HM console:** the Payments tab gains invoices (list, manual create, resend,
  void, record payment, refund).
- `webui` routeTable entries for every new page (convention #13); flash vs inline
  per convention #14.

## Testing

- Migration up/down tests for every new migration (registry seed + FK backfill,
  invoice backfill, status/kind widenings with down-rewrites).
- Go e2e against `FakeProvider`: checkout → webhook → paid/auto-grant loop
  (mixed cart: instant + balance items, split GL assertions); session expiry
  (withdrawn, charges voided, spot released); refund (card + offline); invoice
  auto-generation on grant/renewal/waitlist; manual invoice; invoice numbering;
  find-or-create GL (dup → existing row); report sums over seeded data (incl.
  refund negatives); realm guards (non-admin 403, stranger 404).
- Webhook: signature verification tested with Stripe's real signing scheme against
  a test secret; bad signature 401; unconfigured 503; idempotent replay.
- Pure unit tests: convenience-fee math, invoice reference formatting, report CSV
  row building.
- Web (Vitest+RTL+MSW): Finances page, GLCodeSelect (find + create paths), builder
  instant-purchase setting, cart add/remove + checkout redirect, the checkout
  log-in/create-account gate (signed-out → sign-up form; cart intact after),
  invoice page (pay button gating), reports render + CSV link.
- Manual sandbox smoke (Stripe CLI `listen --forward-connect-to`) once available;
  not part of the automated gate.

## Delivery slices (each its own plan)

1. **Finances setup** — GL registry + migration off free-text, `GLCodeSelect`,
   finance settings (convenience fee), Stripe Accounts v2 onboarding + status +
   thin-event webhook, `/admin/finances` page. The plan must inventory
   every query reading `permit_types.gl_code` (`GetPermitTypeGrantInfo`,
   `GetPermitTypeWaitlistFee`, `ListPermitTypes`/`Create`/`Update`, the
   `granted_permits.sql` detail read, …) — after the column drop, raise-time
   snapshot paths join `gl_codes`; migration + query changes land together.
2. **Invoices** — entity + numbering + backfill, auto-generation from lifecycle
   charges, email + tracking, boater invoice page, HM manual invoices/resend/void,
   invoice-level offline record-payment (payments rows).
3. **Online payments** — cart, the checkout log-in gate + inline sign-up (the
   first self-registration endpoint, unverified-email stance per decision 10),
   `POST /checkout`, Checkout sessions on connected accounts, success/expiry
   webhooks + cancel teardown, convenience fee, instant-purchase permit-type
   flag + `pending_payment` + auto-grant, refunds.
4. **Reports** — the three reports + CSV export.

## Out of scope (future)

Initiating partial payments/refunds and payment plans; dispute/chargeback workflow (manual in
the Stripe dashboard for now); ACH/bank-debit payment methods; accounting-system
export formats (MUNIS/VADAR) pending a real spec; Stripe Tax; platform application
fees; instant purchase for mooring types; recurring/auto-renewal billing.
