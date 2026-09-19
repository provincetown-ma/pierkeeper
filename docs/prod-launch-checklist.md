# Finance module — production launch checklist

A living checklist of everything that must be validated before (and right after) each
finance push to production. **Keep this current: every slice adds its items here in the
same change that builds them** (CLAUDE.md convention #12 applies to this file too).

Promotion flow (documented in CLAUDE.md → Deployment): push `staging` → validate below →
push `master` → verify prod.

**Two Stripe accounts are in play** — don't mix them up:
| Environment | Account | Key |
|---|---|---|
| staging (+ all local/CLI test work) | `acct_1UGhDCFQEk3MzCyU` — "HMDB Inc. sandbox" | `sk_test_…CFQEk3MzCyU…` |
| production | `acct_1UGhD02ZgohEHDKG` — "HMDB Inc." | `rk_live_…02ZgohEHDKG…` |

The Stripe CLI is logged into the **main/live** account, so CLI commands aimed at the
sandbox must pass `--api-key <sandbox sk_test>` (or `stripe login` into the sandbox).
Staging's Connect webhook `we_1UH1BgFQEk3MzCyUIU4iPI0N` is **verified** (enabled,
connect-scoped, all four events, secret on Railway staging). Staging: apex `https://web-staging-9cb1.up.railway.app`,
tenant `https://provincetown-staging.harbormaster.boats`. Staging email lands in the
staging service logs (LogMailer), never inboxes.

## A. Staging validation — slices 1+2 (GL registry, Connect, invoices) — BEFORE the next prod push

Human validation (Arel), on staging:

- [ ] **Finances page** (`/admin/finances`): GL registry lists `4000-MOORING`; add a code
      via the add-row; rename one and confirm the permit-type builder shows the new text.
- [ ] **GL combobox in the permit-type builder**: pick an existing code; type a new one and
      use the `Create "…"` row; save; reopen the type and confirm it round-trips.
- [ ] **Convenience fee form**: switch to pass-through, set a fee GL code, save, reload.
      (The fee isn't charged until slice 3 — this validates config storage only.)
- [ ] **Stripe TEST onboarding**: Finances → "Connect bank account" → complete Stripe's
      test onboarding (fake data: SSN `000-00-0000`, routing `110000000`, account
      `000123456789`) → back on the page, status reaches **"Ready to accept payments"**
      (the `account.updated` test webhook must flip it — this proves the staging webhook
      end to end; the endpoint itself is verified connect-scoped, so a failure here is in
      our handler or the secret, not the Stripe config).
- [ ] **Invoices**: price a permit type → apply as a test boater → grant → invoice appears
      on "My permits & applications" and at `/invoices/{id}`; the tracked invoice email is
      in the staging logs with a working "View invoice" link.
- [ ] **Console Payments tab**: Invoices section lists it; create an ad-hoc invoice
      (New invoice → boater + GL-coded lines); record a check payment (invoice flips paid,
      lines stamped); void an open invoice; resend an email.

## B. Prod push preflight — every finance push

- [ ] Full gate green on the exact merge commit (`go test ./... -timeout 1500s` — the
      `internal/ingest` `TestOverviewRenderE2E` failure is a known local-GDAL issue, not a
      blocker; `pnpm --filter web test` + `build`).
- [ ] Staging deployed the same commit and section-A (or the current slice's) validation done.
- [ ] Migrations reviewed for prod data: 0061 (GL seed + FK swap), 0062, 0063 (invoice
      backfill wraps any existing owed charges — expected on prod: Provincetown's real
      owed charges become open invoices; verify counts after deploy).

## C. Prod verification — immediately AFTER the next prod push

- [ ] `curl https://harbormaster.boats/api/v1/health` → 200; tenant host loads.
- [ ] **Live Stripe webhook config**: the endpoint at
      `https://harbormaster.boats/api/v1/webhooks/stripe` must listen to
      **events on Connected accounts** with `account.updated`,
      `checkout.session.completed`, `checkout.session.expired`, `charge.refunded`.
      (Created manually in the dashboard — NOT yet verified. `STRIPE_WEBHOOK_SECRET` on
      Railway must match its signing secret.) Unsigned POST to the endpoint → 401 proves
      the secret is loaded.
      **How to verify Connect-scoping via the API** (learned the hard way on staging):
      retrieve the endpoint and check that **`application` is a `ca_…` id** — that is the
      marker of a connected-accounts endpoint. There is NO `connect` field on the
      retrieved object (it's create-only and not echoed back), so don't look for one:
      ```bash
      curl -s https://api.stripe.com/v1/webhook_endpoints/<we_id> -u "$KEY:" \
        | python3 -c "import json,sys; d=json.load(sys.stdin); print('connect-scoped:', bool(d.get('application')), '|', d['status'], '|', d['url'])"
      ```
- [ ] `/admin/finances` on the prod tenant: GL registry shows codes seeded from real
      permit types; convenience-fee defaults present.
- [ ] Invoice backfill sanity: `SELECT count(*) FROM invoices` matches the number of
      (tenant, holder) pairs that had owed charges.
- [ ] Prod invoice email: grant (or renew) something real/priced → Postmark sends the
      invoice email with tracking; check the email-activity audit on the application.

## D. Live Stripe account — one-time, before Provincetown connects real banking

- [ ] **Connect platform profile completed in the LIVE dashboard** (Stripe requires the
      platform questionnaire/branding before live Express accounts can be created —
      the first real "Connect bank account" click fails politely until then).
- [ ] **Restricted key permissions** (`rk_live…`): Connect **Accounts (write)** +
      **Account Links (write)** now; **Checkout Sessions (write)** + **Refunds (write)**
      before the slice-3 push. If the first Connect click 403s, broaden the key.
- [ ] Decide who at the town completes Express onboarding (real EIN + bank details) and
      when — that action creates the real connected account.

## E. Slice 3 (online payments) — staging validation items

Added with the slice-3 build; validate on staging (test mode) before its prod push:

- [ ] Instant-purchase permit type: builder flag → Apply page shows purchase; checkout
      requires sign-in; the full cart → Stripe test Checkout (card `4242 4242 4242 4242`)
      → success page → permit auto-issued (pending number) → HM notified.
- [ ] Split cart: instant item + an owed invoice paid in ONE test payment; both settle;
      reporting rows carry separate GL codes (verifiable in slice 4).
- [ ] Convenience fee: pass-through adds the fee line at checkout with its GL code;
      absorb mode doesn't.
- [ ] Abandon/cancel: backing out of Checkout releases the reserved spot/capacity and
      voids the pending charges/invoice.
- [ ] Refund: HM refunds a test card payment → money returns in Stripe test mode; charges/
      invoice/payment flip refunded; `charge.refunded` webhook idempotency (refund from the
      Stripe dashboard too, confirm our ledger follows).
- [ ] Webhook signature: unsigned POST → 401; staging webhook deliveries visible in the
      Stripe test dashboard with 200s.

## F. Post-launch (first real money)

- [ ] First live payment end-to-end with a real card for a small amount; confirm payout
      settles to the town's bank; refund it if it was a test transaction.
- [ ] Postmark invoice emails delivering (not spam-foldered) for real boaters.
- [ ] Rotate `POSTMARK_WEBHOOK_SECRET`/`STRIPE_WEBHOOK_SECRET` procedure documented (see
      CLAUDE.md email-tracking + finance sections).
