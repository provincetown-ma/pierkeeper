# ACH (bank) payments — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A boater can pay an invoice (or part of it) from a US bank account (ACH Direct Debit) through the same in-app Stripe payment form, choosing between bank and card with each method's fee shown BEFORE they choose; the municipality configures ACH fees and a cap on the fees it covers.

**Spec:** `docs/superpowers/specs/2026-09-28-payment-methods-and-activity-design.md` — decisions 1 (channel), 2 (as revised 2026-09-29: paid at authorization, reversed if the bank returns it, no automatic rebilling), 3 (per-method fees + contribution cap), 4 (our method chooser). Slice 3 (pay at apply / SetupIntent) is OUT of scope.

**Harbormaster rules (verbatim intent, 2026-09-29):**
1. The permit counts as PAID as soon as the ACH authorization succeeds.
2. If the ACH later fails, the fee is owed again on the same invoice; the permit stays issued (only the harbormaster cancels, manually).
3. The holder gets an email telling them to pay; the harbormasters get an email that this person's payment failed.
4. The record returns to "Needs your action" ("Payment failed: follow up or cancel").
5. Nothing rebills automatically. A boater is charged only after their own action.

**Stripe facts (checked 2026-09-29):**
- Connected accounts need the Accounts v2 merchant capability **`ach_debit_payments`** (v1 name `us_bank_account_ach_payments`). New accounts request it at creation; existing accounts are updated once. The PLATFORM must also have US bank account enabled in its Dashboard (Settings → Payment methods) — an operator step, per environment.
- A bank payment completes Checkout with `payment_status=unpaid`; Stripe later sends `checkout.session.async_payment_succeeded` or `…_failed` (up to ~4 business days). Both are already subscribed.
- `excluded_payment_method_types` accepts `card` and `us_bank_account`, but NOT `link`. A bank session therefore excludes card and every other method; Link can still appear. Settlement records what actually paid (`PaymentCard`), and a bank session settled `paid` immediately is treated as an immediate payment.
- Stripe ACH pricing: 0.8% capped at $5.00 (defaults; the municipality can edit).

**Conventions:** OpenAPI first (`make generate`), sqlc only, tests with every change, CLAUDE.md + `docs/prod-launch-checklist.md` in the same change, Simplified Technical English. Gate = `cd backend && go test ./... -timeout 1500s` + `pnpm --filter web test` + `pnpm --filter web build`. Test DB: `HARBOR_TEST_DATABASE_URL=postgres://arelenglish@localhost:5433/postgres?sslmode=disable`. Tools: `PATH="$(go env GOPATH)/bin:$PATH" make generate`; add new migrations to `backend/sqlc.yaml`'s explicit list.

---

## Task 1 — The channel discriminator (groundwork, no visible change)

`payments.method='card'` currently ALSO means "this is the online Stripe attempt". Bank payments break that.

Migration **0071**:
- `payments.channel text NOT NULL DEFAULT 'offline' CHECK (channel IN ('online','offline'))`; backfill `'online' WHERE method='card'`.
- widen `payments.method` CHECK to add `us_bank_account`; widen `payments.status` CHECK to add `processing`.
- `payments.ach_failed_at timestamptz` (set when a bank payment fails after it was accepted).
- Re-create the 0064 pieces keyed on `channel='online'` instead of `method='card'`: the `payments_one_pending_checkout_per_invoice` unique index and the `reject_charge_change_during_checkout()` trigger function (both `method = 'card' AND status = 'pending'` tests).
- Down: restore the 0064 definitions; refuse (RAISE) if any `us_bank_account` or `processing` row exists.

Queries/Go to repoint (every one found by grep):
- `CreatePendingCardPayment` → `CreatePendingOnlinePayment` taking `method` (card | us_bank_account) and writing `channel='online'`.
- `GetPendingCheckoutForInvoice`, `HasLegacyPendingCheckoutForHolder`, `PaymentHasPendingCheckout`, `ListCardPaymentsMissingDetails`: `channel='online'`.
- `GetPaymentForRefund`/`GetPaymentByIntentForRefund`/`ListRefundablePaymentsForPermit`: also select `channel`.
- `finance/refunds.go`: every `method == "card"` / `!= "card"` decision that means "goes through Stripe" becomes `channel == "online"` (lines ~73, 122, 177, 434, 489).
- `MarkPaymentChargesPaid` / `MarkPaymentFeePaid` / the partial `AllocatePaymentTx(..., "card", ...)`: take the payment's method, not a literal.
- Tests: migration up/down + backfill (`migrate_channel_test.go`); the whole existing suite passes unchanged.
- **Migration 0072 (added after review):** a `BEFORE INSERT OR UPDATE` trigger sets `channel` from `method` (card/us_bank_account → online). During a deploy the OLD binary still inserts card payments without a channel; without the trigger they would be stored `offline`, slip past the one-attempt guard, and refund "offline" without returning money.

## Task 2 — Per-method fees + the municipal contribution cap (pure + settings)

Migration **0073** on `finance_settings`: `ach_fee_percent_bp int NOT NULL DEFAULT 80`, `ach_fee_fixed_cents int NOT NULL DEFAULT 0`, `ach_fee_cap_cents int NOT NULL DEFAULT 500`, `contribution_cap_cents int NULL` (**NULL = cover the whole fee — today's absorb behaviour; 0 = cover nothing**; never collapse these).

Pure `finance.PayerFeeCents(method, subtotal int, s FeeSettings) int` — the ONE rule for both modes:
- The municipality's contribution C: absorb + no cap → the whole fee (payer pays 0); absorb + cap → C = cap; pass_through → C = 0.
- The payer covers `P = max(0, T − S)` where T is the smallest total such that `T − stripeFee(T) ≥ S − C`.
- Card: `stripeFee(T) = r·T + fixed` → `T = ceil((S − C + fixed) / (1 − r))`.
- Bank: `stripeFee(T) = min(cap, ceil(r·T) + fixed)` → compute the uncapped T; if its fee reaches the cap, `T = S − C + cap` (a flat fee needs no gross-up — grossing it up overcharges every large ACH payment).
- `ConvenienceFeeCents` stays as the card, C = 0 case (all current callers unchanged).
- Tests (table): the spec's $720 example (cap $10: bank $0, card $11.82); no cap → both $0; pass-through → bank $5.00, card $21.82; cap boundaries (one cent below / at / above); an ACH amount past $625 where the flat $5 must NOT be grossed up; invariant sweep: town nets ≥ S − C, never more than a cent over.
- `GET/PUT /admin/finance-settings` gain `achFeePercentBp`, `achFeeFixedCents`, `achFeeCapCents`, `contributionCapCents` (nullable), validated (≥ 0, bp < 10000). The web Finances page edits them.

## Task 3 — The connected account can take bank payments

- `tenant_stripe_accounts.bank_payments_status` (same `unknown|active|pending|restricted|unsupported` vocabulary) — migration 0074.
- `PaymentProvider.CreateAccount` requests `ach_debit_payments` beside `card_payments`; new `RequestBankPayments(ctx, accountID)` updates an existing Accounts v2 merchant to request it; `GetAccount` parses its status.
- `finance.Status` gains `bankPaymentsStatus` + `canAcceptBankPayments` (= active and not closed). `POST /admin/finance/bank-payments` requests the capability for an existing account (idempotent).
- The v2 webhook refresh path stores the new status (the existing include-complete refresh covers it once parsed).
- Contract tests for the v2 create/update payloads and the status parse; fake provider support.

## Task 4 — Choose the method, then pay

- `GET /invoices/{id}/payment-options?amountCents=` (holder) → `[{method, available, feeCents, totalCents, settles}]` for card and bank, computed by `PayerFeeCents`, so the page never states a fee it has not calculated for this town, method and amount.
- `POST /invoices/{id}/checkout {method, amountCents}`: the session excludes every method except the chosen one (card: today's list; bank: `card` + all others); the fee line is priced by `PayerFeeCents` for that method ("Bank processing fee" / "Card processing fee"); `payments.method` records the choice. A different METHOD than the open attempt restarts it, like a different amount.
- A bank choice when the account cannot take bank payments → 409 with a reason.

## Task 5 — Bank settlement lifecycle (the harbormaster's rules)

- `checkout.session.completed` with `payment_status=unpaid` on a **bank** attempt: settle the ledger now (lines paid with method `us_bank_account`, allocation exactly as today incl. part-payments), payment status **`processing`**. (A card attempt that completes unpaid stays pending, as today.)
- `async_payment_succeeded` on a processing payment: status → `succeeded` (ledger already paid; idempotent).
- `async_payment_failed` on a processing payment (one tx): payment → `failed`, `ach_failed_at = now()`; its paid non-fee lines → `owed` again (keep `payment_id`, clear method/paid_at/reference — the owed line keeps the link to the failed payment until someone pays); its fee line → `void`; invoices re-derived. **Post-commit:** email the holder (kind `payment_failed`, tracked: "Your bank payment of $X did not go through. Your permit stays active. $X is due again — pay online by card or bank, or by check or cash at the office.") and the active harbormasters ("<holder>'s bank payment of $X failed. The permit stays active and is back in your queue."). No retry, no automatic charge.
- A refund of a `processing` payment → 409 "Wait until the bank payment clears" (Stripe cannot refund an uncleared debit).
- Record what actually paid: `recordPaymentCard` extends to bank payments (`payment_method_details.us_bank_account.last4`, brand `us_bank_account`, bank name optional) and Link. A bank session that settles `paid` at once (Link) is treated as an immediate payment.
- Tests (fake provider, signed webhooks): succeed after days; fail after appearing paid (ledger re-owed, fee voided, both emails, permit still active, record in "Needs your action"); re-delivery of every event. A processing payment has already settled the ledger, so nothing is owed and no second payment can start.
- From the Task 1 review: `ListCardPaymentsMissingDetails` now includes bank payments — rename it `ListOnlinePaymentsMissingDetails`, and make `PaymentCard` read `us_bank_account.last4`.

## Task 6 — Queue, activity and record

- `activity.go` decides "applicant paid" vs "harbormaster recorded" with `method == "card"`: switch it to `channel` (and select `channel` in `ListPaymentsForPermitRecord`), or a bank payment reads as recorded by the harbormaster.
- `QueueApplication.paymentFailed` (a record with an owed line whose payment has `ach_failed_at`) → `queueLane` "action": "Payment failed: follow up or cancel".
- Activity: "Paid $X by bank •••• 6789 (clearing)" while processing; "Bank payment of $X failed" (system) with the date; the existing refund lines unchanged.
- `PaymentBadge`/`FeeLine` unchanged (the ledger says paid while clearing — the harbormaster's rule 1); the invoice and record page show "Bank payment clearing — started <date>; usually up to 4 business days. You do not need to pay again."

## Task 7 — Web

- InvoiceShow: a method chooser BEFORE the payment form — "Pay by bank — $0.00 fee · clears in up to 4 business days" / "Pay by card — $11.82 fee · immediate", from `payment-options`, respecting the part-payment amount; then the existing Elements form.
- Finances: the ACH fee fields, the contribution cap ("Cover processing fees up to $__ per payment; blank = cover them all"), and the bank-payments status with an "Enable bank payments" button for an existing account.
- `cardLabel`: `us_bank_account` → "Bank".
- Widen the OpenAPI `InvoicePayment.method` enum with `us_bank_account` (the handler casts `p.Method` into it).

## Task 8 — Docs, checklist, operator steps

CLAUDE.md (payments, finance settings, queue), `docs/prod-launch-checklist.md` (a new section: enable US bank account on the platform in each environment's Dashboard; request the capability on each existing account; test bank numbers `000123456789` / routing `110000000`, and the failing account `000111111116`), and the spec's status.

## Out of scope
Pay at apply (spec slice 3), post-settlement ACH returns that arrive as disputes (log + manual handling for now; a later slice), saved bank accounts.
