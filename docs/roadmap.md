# Roadmap

> Moved from `AGENTS.md` on October 26, 2026, without changes. `AGENTS.md` keeps
> the rules for every change and an index of these files. Update this file in the same
> change as the code it describes (convention #12).

## Roadmap (each its own spec → plan → build)

- ~~Auth + roles (self-hosted sessions).~~ **Done** — see "Auth (built)" above.
- Tenant theming end-to-end (ownership-visibility policy is **done** — see Geospatial).
- The Tideline look (#338 to #349 and #314): the plan is `docs/superpowers/plans/2026-12-07-tideline-rollout.md`.
- ~~Geospatial domain (PostGIS): harbor boundary, restricted areas, moorings, approved
  waters, authoritative validation.~~ **Done** — see "Geospatial / maps" above.
- ~~Moorings UX (map view, ownership display, admin editor, apply flow).~~ **Done** —
  see "Applications / lifecycle". A person applies from the map's side box or from
  `/apply` (point / claim-existing; the old claim-box kind was collapsed into point
  in migration 0030). The old "Get a mooring" apply mode is gone.
- ~~Application lifecycle state machine + review queue.~~ **Done** — see above.
- ~~**Permit-type builder** — the HM defines permit types (price, frequency, typed custom
  fields, spatial mode: none/area/spots — now none/area/inventory) by extending the catalog.~~ **Done** — see "Permit
  types (built)" above. Boater apply→grant, HM issue→permit instance, and folding moorings
  into permit types are all delivered (see "Applications / lifecycle"); each type now also
  carries a per-municipality URL **slug** with admin + boater **deep links**
  (`/admin/permit-types/:slug`, `/apply/:slug`). (Next: online payment/purchase.)
- **Text sign-in and text messages (#284).** A person with only a phone cannot sign in yet
  (issue #15 added the phone, `identities.phone`, as E.164 and not unique). Next: text messages
  to that phone, text sign-in, phone verification, and a unique index on VERIFIED phones. Also
  drop the dead column `users.email` (nothing reads it for output).
- **Inventory** (spec `docs/superpowers/specs/2026-10-01-inventory-design.md`):
  - ~~Slice 1 — inventory trees + browse (`/available`, the map layer, apply/issue by unit,
    the admin builder; spots folded into the tree).~~ **Done** — see "Inventory (built)".
  - Slice 2 — ranked choices (an exact unit, or a node plus trait filters), holds at submit for
    review types, first-come-first-served waitlist matching, upgrade requests.
  - Slice 3 — instant purchase per permit type ("Sell instantly" vs "Harbormaster reviews
    first"; pay and own at once, number pending; 30-minute checkout hold; folds in the
    instant-purchase part of finance slice 3b).
  - Slice 4 — ranked choices for moorings (an exact mooring, a mooring field, or any open one).
- **Vessels** — first-class vessels, **GLOBAL (identity-owned) since the unified-identity work
  (migration 0053)**: a person's vessels + reusable `insurance_policies` are shared across every
  municipality they use, visible to an HM only via usage-links. Municipality-scoped seeded **vessel
  types** (each a `show`/`requirement` field schema) drive a `commercial`-flag smart form. **Fully
  delivered** (Phase 1a + 1b + 2 + global): data model + seed + self-service `/account/vessels` +
  the shared `internal/fields` validator + `DynamicField`; HM usage-link read surfaces
  (`/admin/vessels`, broadened `/admin/users` directory with `?role` + vessel counts, per-user
  vessels/insurance); the Phase 2 vessel-type configurator (`/admin/vessel-types`); and the
  mooring-application vessel-picker (apply sizes the swing radius from the chosen global vessel's
  LOA) — see "Vessels (built …)" above.
- Billing (Stripe Connect, decomposed into slices):
  - ~~Tenant-configured **product/service catalog** (e.g. mooring permit, kayak rack),
    each carries a price and a **GL code**.~~ **Done**, now superseded by the permit-type
    builder above (`products` → `permit_types`).
  - ~~**Stripe Connect onboarding** — per-municipality Accounts v2 merchants (full Dashboard) so
    funds settle directly to the municipality.~~ **Done** (finance slice 1) — see
    "Finance — GL registry + Stripe Connect" above. Zero application fee (software is
    billed separately; the platform is a pure passthrough). **Invoices/offline payments
    (slice 2) and online invoice Checkout + whole-payment refunds (slice 3a) are also done.**
    Remaining per `docs/superpowers/specs/2026-09-17-finance-stripe-design.md`: cart +
    instant purchase/auto-grant (slice 3b), and fuller reports (slice 4; the first two — money earned and money owed — are built, see "Accounting reports"). **Plus a per-method
    payment slice** (not yet specced): before bank payments, every Checkout Session excluded ACH/BNPL/
    wallets because the ledger settles only on
    `payment_status=paid` and the pass-through fee is frozen at the card rate before the
    payer chooses. Accepting them needs (a) a **settlement channel discriminator** — **done**
    (migration 0071, `payments.channel`; see "Online invoice payment"); (b) **per-method fee configuration**
    on `finance_settings` (ACH is a different rate and is usually capped); (c) a payer-facing
    **method chooser in our invoice UI** (Stripe had no allowlist on Checkout Sessions until
    API endive added `allowed_payment_method_types`, and has no hook to reprice a fee line
    after the payer picks); and (d) **delayed-settlement handling**
    (`checkout.session.async_payment_succeeded`, a "processing" invoice state). Stripe's own
    `automatic_surcharge` is a private preview needing a third-party provider app, so it is
    not a shortcut here. The spec for that work is
    `docs/superpowers/specs/2026-09-28-payment-methods-and-activity-design.md`; its slice 4
    (the refund email + the permit activity record) is **built** — see "Online invoice
    payment" and "Permit show page". Slices 1–2 (the `channel` column; per-method fees with a municipal contribution cap;
    bank (ACH) payments, plan `docs/superpowers/plans/2026-09-29-ach-payments.md`) are
    **built**. Slice 3 (pay at apply via SetupIntent) is next.
    (A gap found on the way is fixed: `Submit` now emails "application received" to a
    logged-in applicant who is already a member too. Arm (a) of the applicant switch once
    left `toEmail` empty, so only anonymous and auto-joined applicants got it.)
  - ~~**Invoices + line items + payment status** behind a `PaymentProvider` interface;
    the product's GL code + name + price are **snapshotted onto each invoice line item**
    at purchase (stable history). GL code = accounting category (single account), not a
    routing key.~~ **Done** (charges remain the atomic lines; invoices present them;
    payments represent settlement/refund events).
  - ~~**Offline charges ledger** (Slice 3): grant/waitlist raise `owed` charges; HM records
    cash/check/other payments or voids; boater sees charges + balance.~~ **Done** — see
    "Billing — charges ledger / offline payments" above. (Web pages C1/C2 built.)
  - **Lifecycle integration** — assigning a mooring raises the permit invoice.
- Admin console: municipality CRUD + branding + domains + first-admin invite is
  **done** (see "Platform console (built)"). Remaining: a full audit-log *viewer* (rows
  are already recorded), municipality soft-disable/delete, richer user management.
- Tracker (`/admin/tracker`): part 1, the items, is **done** (#301; see "Tracker" in
  `docs/architecture/platform-console.md`). Part 2, comments, history and emails, is built
  (#303). Part 3, attachments, is built (#304). Issues always stay in GitHub, and the tracker
  mirrors them (#353), adds the agent API key (#305), and creates or links GitHub issues
  from ideas (#354). The feedback button (#25) is built ("Feedback button" in the same file).
- ~~Marketing page (logged-out apex).~~ **Done** — `pages/Landing.tsx` is a full SaaS
  marketing page with scoped `Landing.css` styles. It includes an interactive product
  screenshot gallery with map, application, and payment views. Screenshots show actual app
  pages with fictional API data; the map example is Gloucester's inner harbor. `scripts/capture-product.cjs` captures them from a local
  Vite server using Playwright. Images live in `web/public/product/`. Staff and resident sections, setup steps, and expandable FAQs explain the product.
  Demo links use email; sign-in links open `/login`. Tenant apex / hosts
  render the full-bleed harbor map.
