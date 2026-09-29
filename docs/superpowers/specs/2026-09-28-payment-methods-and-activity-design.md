# Payment methods, pay-at-apply, and the permit activity record (design)

**Date:** 2026-09-28
**Status:** Draft for approval
**Scope:** ACH as a payment option with per-method fees and a municipal absorb cap;
paying at apply time with the card charged at grant; a refund email; and one activity
record on a permit showing payments, refunds, emails and status changes.

These four arrived as separate requests. They are one document because they all change the
same surfaces — what a boater is charged, when money actually moves, and what the record
says afterwards — and because the first of them cannot be built without groundwork the
other three also need.

## Context — what already exists

- **Online card payment works** (finance slice 3a): Checkout Sessions with
  `ui_mode=elements` on the municipality's own connected account, a direct charge, settled
  by the `checkout.session.completed` webhook. Refunds are whole-payment and authoritative.
- **The convenience fee is a real invoice line**, raised at session creation in
  `pass_through` mode and **grossed up** so the municipality nets the invoice.
- **Every Checkout Session excludes ACH, pay-by-bank, BNPL and wallets**
  (`nonCardCheckoutMethods`). Two reasons, and both must be answered before ACH can be
  offered: the ledger only credits on `payment_status=paid`, so a delayed method would
  leave a payer believing a still-open invoice was settled; and the fee line is priced at
  the card rate and frozen *before* the payer chooses a method.
- **Charges are raised at GRANT**, not at apply. A submitted application has no charges and
  nothing to pay, which is why the permit page now reads "Nothing due yet".
- **Every event this work needs to display is already recorded**: `permit_application_events`
  (status history with actor), `payments`, `payment_refunds`, and `email_messages` with its
  `email_events` open/click timeline. Nothing composes them.

## Decisions

### 1. `method` must stop doubling as "this is the online attempt"

`payments.method='card'` currently means two things at once: the instrument, and "this row
is the online attempt". Three queries in `queries/payments.sql` rely on the second meaning —
`CreatePendingCardPayment`, both pending-attempt lookups, and `MarkPaymentChargesPaid`.

Widening the `method` CHECK to admit `us_bank_account` would silently change what those
queries select, which is how a boater ends up with two live payment attempts on one invoice.

**Add a `channel` column (`online|offline`)** and repoint those queries at
`channel='online'`. `method` then means only the instrument. The migration backfills
`channel='online' WHERE method='card'` and `'offline'` otherwise, which is exactly true of
every existing row: card is the only online path today.

This slice is invisible to users and must land on its own.

### 2. Delayed settlement: hold the ledger, surface the attempt

ACH takes days and **can fail after appearing to succeed**. The safe shape is to change as
little of the ledger as possible:

- **Charges stay `owed` until the money actually arrives.** No new line status, no change to
  `billing.StatusForLines` precedence. An invoice with a processing payment is still open,
  because the municipality does not have the money.
- **`payments.status` gains `processing`.** The existing one-pending-attempt guard already
  stops a second payment, so a boater cannot pay twice while ACH clears.
- **The UI reads the attempt, not the ledger**: "Payment in progress — started 2 October,
  usually 3–5 business days. You do not need to pay again."
- Settlement stays where it already is: `checkout.session.async_payment_succeeded` credits
  the ledger, `async_payment_failed` fails the attempt and voids its fee. Both are already
  subscribed and handled.

**A failure days later must be visible**, not silent. It raises no new charge — the lines
were never marked paid — but it emails the boater and shows on the permit record.

### 3. Per-method fees, and the absorb cap

`finance_settings` gains ACH rates (`ach_fee_percent_bp`, `ach_fee_fixed_cents`,
`ach_fee_cap_cents` — Stripe's ACH is 0.8% capped at $5.00, against 2.9% + $0.30 for card)
and **`absorb_cap_cents`**: the most a municipality will absorb on one payment.

Behaviour in **absorb** mode:

| Computed fee | What happens |
|---|---|
| at or below the cap | the municipality absorbs it, as today; no fee line, payer sees one price |
| above the cap | the payer chooses: **bank transfer, free to them**, or **card, with the fee as a line** |

On a $720 mooring permit at 2.9% + $0.30, the card fee is $21.82 and ACH is $5.00. A $200
cap absorbs both. A $10 cap absorbs ACH and asks a card payer to cover the card fee — which
is the behaviour asked for: the expensive instrument stops being free at the town's expense,
and the cheap one is always available.

In **pass_through** mode the fee is simply priced per method, and ACH is materially cheaper
for the payer.

**Open question for the municipality, not for engineering:** above the cap, does the card
payer cover the *whole* fee or only the *excess above the cap*? Whole fee is simpler to
explain on an invoice and is what this spec assumes. Excess-only is defensible and is a
one-line change to the calculation. This needs a decision before the slice is built.

### 4. The method chooser has to be ours

Stripe offers no allowlist on Checkout Sessions — only `excluded_payment_method_types` or a
payment method configuration — and no hook to reprice a line after the payer picks. So the
fee can only be honest if the method is known **before** the Session exists.

The payer therefore chooses on our invoice page first:

> **Pay by bank** — free · takes 3–5 business days
> **Pay by card** — $21.82 processing fee · settles immediately

Then the Session is created with the other methods excluded and the fee line already priced
for the chosen one. This also keeps the existing "fee frozen at creation" guarantee intact
rather than weakening it.

### 5. Pay at apply is a SAVED CARD, not an authorisation hold

The request was to authorise at apply so a card problem surfaces while the boater is still
present, and to charge at grant.

**A real authorisation cannot do this.** An online card authorisation is valid for about
seven days; extended holds are limited to merchant categories like lodging and vehicle
rental, which a municipal permit is not. Harbormaster review routinely takes longer than a
week, so the hold would expire and the PaymentIntent would cancel before grant — silently,
and for exactly the applications that took the longest.

**Use a SetupIntent** (save the card for later, off-session). It achieves what was actually
wanted: the card is validated with the issuer at apply, 3-D Secure is completed then and
there while the boater is present, and a bad card fails immediately rather than at grant. It
does not hold funds, so nothing expires.

At grant, charge off-session against the saved method. Three outcomes:

- **Succeeds** — the permit is granted and paid in one step.
- **Declines** — the permit is still granted, the charge stays `owed`, the boater is emailed,
  and the record sits in the applicant-action queue. This is what was asked for.
- **`authentication_required`** — the bank wants the boater present. Same as a decline, with
  copy that sends them to the invoice to confirm.

Saving a card is not payment authority in perpetuity: the consent shown at apply must say
what will be charged, when, and that it happens on approval.

### 6. Refund email, and one activity record

- **Refund email** (kind `refund`, tracked): sent when coverage is authoritatively full, not
  when an attempt is created, so a pending or failed refund never tells a boater their money
  is back. Today a refund is entirely silent to them.
- **Activity record** on the permit page: one read-only composition of
  `permit_application_events` + `payments` + `payment_refunds` + `email_messages`, newest
  first, each entry with a time, an actor (applicant / harbormaster / system) and a plain
  sentence. No new writes and no new source of truth — everything is already recorded. The
  harbormaster's application workspace already shows a version of this; the permit record,
  which is the page anyone actually links to, shows none of it.

## Data model

Migration **0068** (channel + processing), migration **0069** (fees + saved cards):

```
payments
  + channel text NOT NULL DEFAULT 'offline' CHECK (channel IN ('online','offline'))
      -- backfill 'online' WHERE method='card'
  + method CHECK widened: card | us_bank_account | cash | check | other
  + status CHECK widened: pending | processing | succeeded | failed | refunded

finance_settings
  + ach_fee_percent_bp    int NOT NULL DEFAULT 80      -- 0.8%
  + ach_fee_fixed_cents   int NOT NULL DEFAULT 0
  + ach_fee_cap_cents     int NOT NULL DEFAULT 500     -- Stripe caps ACH at $5.00
  + absorb_cap_cents      int NOT NULL DEFAULT 0       -- 0 = absorb everything (today)

saved_payment_methods                                   -- identity-owned, like vessels
  id, identity_id, tenant_id, stripe_payment_method_id,
  brand, last4, exp_month, exp_year, setup_intent_id, created_at
```

`absorb_cap_cents` defaulting to 0 meaning "absorb everything" preserves today's behaviour
for every existing municipality.

## Delivery slices

Each is its own plan, and each ships behind the existing gate.

1. **Channel discriminator + processing state.** No user-visible change. Pure groundwork,
   and the riskiest thing in the document, because it touches queries that decide whether a
   second payment attempt can exist.
2. **Per-method fees, absorb cap, method chooser, ACH enabled.** Needs slice 1 and the open
   question in decision 3 answered.
3. **Pay at apply.** SetupIntent at apply, off-session charge at grant, failure to the
   applicant queue with an email.
4. **Refund email + activity record.** Independent of 1–3.

**Slice 4 can jump the queue**, and probably should: it is the smallest, it needs none of
the groundwork, and a silent refund is a live problem today.

## Testing

Everything drives the `FakeProvider`, as the existing money tests do — no automated test
touches Stripe. The cases that matter:

- ACH that succeeds days later, and **ACH that fails days later** after appearing to work.
- A second payment attempt refused while one is processing.
- Fee at the cap, one cent below, and one cent above.
- Off-session charge at grant: success, decline, and `authentication_required`.
- A refund email sent only on full authoritative coverage, and **not** on a pending or
  failed attempt.
- The migration's backfill: every pre-existing card payment becomes `channel='online'`.

## Out of scope

Cart and instant purchase (finance slice 3b), reports (slice 4), and refunding to a method
other than the original.
