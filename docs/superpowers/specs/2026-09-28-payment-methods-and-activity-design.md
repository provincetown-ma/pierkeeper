# Payment methods, pay-at-apply, and the permit activity record (design)

**Date:** 2026-09-28
**Status:** Approved; slices 1, 2 and 4 built (ACH: plan 2026-09-29-ach-payments.md). Slice 3 open.
**Scope:** ACH as a payment option with per-method fees and a cap on what a municipality
covers;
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

### 2. Delayed settlement: paid at authorization, reversed if the bank returns it

**Decided by the harbormaster (2026-09-29), replacing "hold the ledger until the money
arrives".** ACH settles over days and can fail after it appears to succeed. The permit does
not wait for it:

- **Paid when the ACH authorization succeeds.** The record reads paid and the permit is
  issued as if the money had arrived. Charges flip to `paid` at authorization
  (`checkout.session.completed` with an ACH `processing` payment), not at settlement.
- **If the ACH later fails** (`checkout.session.async_payment_failed`, or a return after
  settlement), the charges go back to `owed` on the same invoice, exactly like a refund that
  leaves the permit active. **The permit stays issued.** Only a harbormaster cancels it,
  manually.
- **Two emails on failure.** The holder is told the payment failed and how to pay again
  (card, or check or cash at the office). The harbormasters are told whose payment failed.
- **The record returns to the queue.** A granted permit with a balance due already sits in
  "Waiting on others"; a failed ACH payment must put it in **"Needs your action"**, with a
  next step such as "Payment failed: follow up or cancel", so it is not mistaken for an
  ordinary unpaid invoice.
- `payments.status` still gains `processing`, so the payment row is honest about the money
  while the ledger is not: a processing payment has paid charges and no settled money. The
  one-attempt guard stops a second payment while it clears.

**No automatic rebilling (confirmed 2026-09-29).** A failed ACH payment never retries a
charge or debits any method on its own. It notifies the holder and the harbormasters and puts
the fee back as a balance owed; someone must act. The same rule holds everywhere: a boater is
charged only after their own action (applying, paying, renewing), or a card on file the
harbormaster charges deliberately.

This shares its ledger mechanics with the refund-only rule already built (re-raise the owed
lines, linked by `charges.reraised_from`; migration 0068), so a failed ACH payment and a
refund-only leave the record in the same state.

### 3. Per-method fees: the municipality's contribution is capped, the payer covers the rest

There are two modes, and ONE rule underneath them.

**Mode 1 — the municipality covers the fee.** Optionally it caps what it will cover, as a
dollar amount. The cap applies to whichever method the payer chooses: the municipality pays
`min(fee, cap)` and the payer covers whatever is left. With no cap, the payer never pays a
fee, whichever method they pick — today's behaviour.

**Mode 2 — the municipality passes the fee on.** The payer covers the fee for the method
they choose.

So in every case:

```
payerPays = max(0, feeForChosenMethod − municipalContribution)

  mode 1, no cap  → contribution = the whole fee  → payer pays 0
  mode 1, cap C   → contribution = min(fee, C)    → payer pays max(0, fee − C)
  mode 2          → contribution = 0              → payer pays the whole fee
```

Pass-through is the cap-of-zero case, which means one function serves both modes and they
cannot drift apart.

**What the payer sees, before choosing** — this is the requirement, not a nicety. On a
$720.00 permit at 2.9% + $0.30 for card and 0.8% capped at $5.00 for bank, with a $10.00 cap:

| Method | Fee | Town covers | **You pay** |
|---|---|---|---|
| Bank transfer | $5.00 | $5.00 | **$0.00** — total $720.00 |
| Card | $21.52 | $10.00 | **$11.52** — total $731.52 |

With no cap, both read **$0.00**. (Corrected 2026-09-29: the card share is $11.52, not $11.82. The payer's
total is $731.52; Stripe takes $21.22 + $0.30 = $21.52 of it, so the town nets exactly $710.00 = $720 − the
$10 it covers. The first version subtracted $10 from the pass-through fee, $21.82, which is Stripe's cut on a
LARGER total and overcharges the payer by $0.30. `PayerFeeCents` and its invariant test are the authority.) In pass-through, the town covers nothing and the two
columns become $5.00 and $21.82. The payer always sees their own responsibility per method
before they commit to one.

**The gross-up still applies, and it generalises.** Stripe charges its percentage on the
total the payer pays, which includes any fee line, so the payer's share must be solved for,
not added. Writing `S` for the invoice subtotal, `r` and `fixed` for the method's rate, and
`C` for the municipal contribution cap:

```
payerPays = max(0, ceil( (S·r + fixed − C) / (1 − r) ))
```

At `C = 0` this is exactly the existing `ConvenienceFeeCents`, so that function generalises
rather than being replaced — one more argument, every current call site passing zero.

**ACH's own cap is a separate thing and must not be confused with the municipal cap.**
Stripe caps its ACH fee at $5.00, so above roughly $625 the fee stops growing and is flat.
A flat fee needs no gross-up: charging $5.00 on top nets the subtotal exactly. So the
calculation is two-branch — solve as above, and if the result puts Stripe's own fee at its
cap, the fee is simply the cap and the payer's share is `max(0, achCap − C)`. Getting this
wrong overcharges every large ACH payment, which is precisely the payments a town most wants
to move to ACH.

### 4. The method chooser has to be ours

Stripe offers no allowlist on Checkout Sessions — only `excluded_payment_method_types` or a
payment method configuration — and no hook to reprice a line after the payer picks. So the
fee can only be honest if the method is known **before** the Session exists.

The payer therefore chooses on our invoice page first:

> **Pay by bank** — no charge to you · takes 3–5 business days
> **Pay by card** — $11.52 processing fee · settles immediately

The figures come from the table above and change with the mode and the cap; the page never
states a fee it has not calculated for that municipality, that method and that invoice.

Then the Session is created with the other methods excluded and the fee line already priced
for the chosen one. This also keeps the existing "fee frozen at creation" guarantee intact
rather than weakening it.

### 5. Pay at apply is a SAVED CARD, not an authorisation hold

The request was to authorise at apply so a card problem surfaces while the boater is still
present, and to charge at grant.

**An authorisation hold is still the wrong tool, though not for the reason I first gave.**
I assumed review routinely runs past the roughly seven days an online card authorisation
lasts; the harbormaster says it does not, so that objection is withdrawn. What remains is
that a hold buys nothing here and costs something: it ties up the boater's available credit
for the whole review, it caps the charge at the amount held — no use when the final fee can
move between apply and grant — and it still expires on the slowest applications rather than
the typical ones.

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
  + ach_fee_cap_cents     int NOT NULL DEFAULT 500     -- Stripe's own cap: $5.00
  + contribution_cap_cents int NULL                    -- most the town will cover per payment
                                                       -- NULL = no cap, cover it all (today)

saved_payment_methods                                   -- identity-owned, like vessels
  id, identity_id, tenant_id, stripe_payment_method_id,
  brand, last4, exp_month, exp_year, setup_intent_id, created_at
```

`contribution_cap_cents` is **nullable on purpose**: NULL means "no cap, cover the whole
fee", which is what every existing municipality does today, and it cannot be confused with
a cap of zero, which means "cover nothing". A NOT NULL column with 0 as the sentinel would
make those two opposite policies the same value.

## Delivery slices

Each is its own plan, and each ships behind the existing gate.

1. **Channel discriminator + processing state.** No user-visible change. Pure groundwork,
   and the riskiest thing in the document, because it touches queries that decide whether a
   second payment attempt can exist.
2. **Per-method fees, contribution cap, method chooser, ACH enabled.** Needs slice 1.
3. **Pay at apply.** SetupIntent at apply, off-session charge at grant, failure to the
   applicant queue with an email.
4. **Refund email + activity record.** Independent of 1–3.

**Slice 4 can jump the queue**, and probably should: it is the smallest, it needs none of
the groundwork, and a silent refund is a live problem today.

## Testing

Everything drives the `FakeProvider`, as the existing money tests do — no automated test
touches Stripe. The cases that matter:

- ACH that succeeds days later, and **ACH that fails days later** after appearing to work:
  the permit stays issued, the charges are owed again, both emails send, and the record
  moves to "Needs your action".
- A second payment attempt refused while one is processing.
- The payer's share at the contribution cap, one cent below it, and one cent above.
- No cap set: the payer pays nothing on either method, in mode 1.
- An ACH payment large enough to hit Stripe's own $5.00 cap, where the flat fee must NOT be
  grossed up.
- Off-session charge at grant: success, decline, and `authentication_required`.
- A refund email sent only on full authoritative coverage, and **not** on a pending or
  failed attempt.
- The migration's backfill: every pre-existing card payment becomes `channel='online'`.

## Out of scope

Cart and instant purchase (finance slice 3b), reports (slice 4), and refunding to a method
other than the original.
