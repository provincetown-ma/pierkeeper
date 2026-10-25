# Live activity feed for the harbormaster (design)

Date: 2026-10-09. Status: approved (approach A: a stored feed table).

## Why

The harbormaster sits in the office, opens one page, and sees everything that happens in the
municipality as it happens: applications come in, messages arrive, payments go through, a
deputy signs in, a resident opens an invoice email. They can go back to any day and time and
narrow the list to one person, one vessel, or one kind of action. Later features (for
example, deputies uploading photos of vessels during a storm) appear in the same feed.

## Decisions

1. **One stored feed table**, `activity_feed`, with one row per interaction. A single helper,
   `feed.Record`, writes the row inside the transaction of the action, so a row exists if and
   only if the action committed. (Not built at read time, not database triggers.)
2. **Everything goes in the feed, at two levels of prominence.** `major`: what a person does
   (resident or staff). `minor`: sign-ins, email delivery status (delivered, opened, clicked,
   bounced, spam complaint), automatic system actions (expiry sweep, waitlist auto-offer, bank
   payment clearing), and an online payment that only started. All rows use the same text size.
   Minor rows use a slightly lighter text color, but they stay in the timeline; "Hide minor" removes them.
3. **Live by polling with an overlap** every 5 seconds. Ids are given at INSERT but rows show
   at COMMIT, so a row with a smaller id can appear after a larger one. The poll therefore asks
   for every row RECORDED since (the newest `recorded_at` it has seen − 5 minutes) and the page
   drops the ids it already has. A transaction that runs longer than 5 minutes can still be
   missed live; it shows on the next reload. Server-sent events can replace polling later.
4. **Admins only** (`RequireAdmin`). The feed is the municipality's; residents never read it.
5. **Kept forever** (a municipal record). The sentence and the names are snapshots: a later
   rename does not rewrite history.
6. **Rule for the future (CLAUDE.md convention #21):** every new kind of interaction calls
   `feed.Record` and adds its kind to the catalog in the same change.

## Data (migration 0083)

`activity_feed` (tenant-scoped, RLS ENABLE + FORCE, `tenant_isolation`):

| column | type | meaning |
|---|---|---|
| `id` | bigserial PK | order and the `before` paging cursor (NOT the live cursor: rows commit out of id order) |
| `tenant_id` | uuid NOT NULL → tenants | |
| `occurred_at` | timestamptz NOT NULL DEFAULT now() | when it happened (shown, filtered) |
| `recorded_at` | timestamptz NOT NULL DEFAULT clock_timestamp() | when the row was written (the live window) |
| `kind` | text NOT NULL | catalog key, e.g. `application.submitted` |
| `category` | text NOT NULL CHECK | `applications, permits, messages, payments, sales, vessels, people, email, setup, system` |
| `prominence` | text NOT NULL CHECK `major|minor` | |
| `actor_kind` | text NOT NULL CHECK `resident|staff|system` | |
| `actor_user_id` | uuid NULL; composite FK `(tenant_id, actor_user_id) → users (tenant_id, id) ON DELETE SET NULL (actor_user_id)` (FK checks bypass RLS; `users_tenant_id_id_key` from 0064) | the membership that acted; NULL for a platform super-admin with no membership, a visitor, or the system |
| `actor_name` | text NOT NULL DEFAULT '' | snapshot ("Jane Doe", "System") |
| `subject_user_id` | uuid NULL; composite FK like the actor | the customer the action is about |
| `subject_name` | text NOT NULL DEFAULT '' | snapshot |
| `vessel_id` | uuid NULL (no FK: vessels are global, may be deleted) | |
| `vessel_name` | text NOT NULL DEFAULT '' | snapshot |
| `application_id`, `permit_id`, `invoice_id` | uuid NULL (no FK; history outlives rows) | |
| `summary` | text NOT NULL | the sentence, plain text |
| `link` | text NOT NULL DEFAULT '' | the ADMIN path to open (convention #20) |
| `detail` | jsonb NOT NULL DEFAULT '{}' | small extra facts (amount, method, status from/to) |

Indexes: `(tenant_id, id DESC)`, `(tenant_id, occurred_at DESC)`, `(tenant_id, recorded_at)`, `(tenant_id, actor_user_id)`,
`(tenant_id, subject_user_id)`, `(tenant_id, vessel_id)`, `(tenant_id, category, id DESC)`.
A GIN trigram index is not needed: text search uses `ILIKE` on the filtered set, limited to 50.

**Backfill** (in the migration; rows inserted ORDER BY the source time so ids follow time;
names from the current `users` → `identities.display_name` → email):
- `permit_application_events`: the first event (`from_status` NULL) → `application.submitted`
  (actor applicant/system) or `application.issued` (actor admin); `to_status` in
  `permit_revoked|permit_renewed|permit_number_assigned` → `permit.revoked|renewed|number_assigned`;
  every other row → `application.status`. `actor_kind` maps `applicant→resident`,
  `admin→staff`, `system→system`.
- `application_messages` → `message.from_staff|from_resident` (system messages skipped).
- `payments`: `processing`, `succeeded`, `refunded` → `payment.received` at
  `COALESCE(succeeded_at, created_at)` (detail: method, channel); failed bank
  (`ach_failed_at`) → `payment.bank_failed`; `refunded` → `refund.issued` at `refunded_at`.
  The invoice comes from `checkout_invoice_id`, else any charge with that `payment_id`.
- `payment_refunds`: only a succeeded row whose payment is NOT `refunded` (a partial) →
  `refund.issued` — a full refund is already the payment row (shown once, as the permit page does).
- `sales` → `sale.recorded`. `broadcasts` → `broadcast.sent`. `email_messages` → `email.sent`;
  `email_events` → `email.*` (tenant, recipient and application via its `email_messages` row).
- `admin_audit_log`, except `sale.record` and `sale.bill_accounts` (the `sales` table covers
  them) → its mapped kind.
Every backfilled row sets `recorded_at = occurred_at`, so history is not inside the live window.
Down: drop the table.

## Server (`internal/feed`)

- `type Event struct { Kind; ActorKind; ActorUserID *uuid; ActorName; SubjectUserID *uuid;
  SubjectName; VesselID *uuid; VesselName; ApplicationID, PermitID, InvoiceID *uuid; Summary;
  Link; Detail map[string]any; OccurredAt *time.Time }`.
- `feed.Record(ctx, q *gen.Queries, tid uuid.UUID, e Event) error` — looks up the kind in the
  catalog (`kinds.go`: kind → category + prominence); an unknown kind is an error (and a test
  failure). Fills a missing name from the membership when the user id is known. Runs in the
  CALLER's transaction. A write failure fails the action (same tx), as the audit log does.
- **Names:** a missing name is filled from the membership, then `identities.display_name`,
  then the email. A super-admin with no membership has `actor_user_id` NULL and their name.
- **Webhooks and workers already run in tenant transactions** (Postmark
  `RecordProviderEmailEvent`; Stripe `SettleCheckout`, `applyRefundTx`, `FailAsyncPayment`;
  the expiry sweep; the messaging worker): they call `feed.Record` in that transaction.
- **`feed.Service.RecordNow(ctx, tid, e)`** opens its own tenant tx; a failure is logged, not
  returned. It is ONLY for writes that have no transaction for the request's municipality:
  - sign-in, at its three entry points: `Login`, `GET /auth/accept` (handoff) and
    `SetPassword` (which signs the person in). At a tenant host only. An identity with no
    membership there is recorded with `actor_user_id` NULL and its name;
  - the global vessel, insurance and document writes (`vessels.Create/Update/Delete`,
    `CreatePolicy/UpdatePolicy/DeletePolicy`, `documents.Upload/Delete`): they run with no
    tenant tx or in the vessel's ORIGIN tenant, so the row goes to the REQUEST's tenant
    (`tenancy.FromContext`) through RecordNow, after the write succeeds (best-effort, stated).
    The person did it on that municipality's site, so its harbormaster may see it.
- **The audit helpers map their action to a kind.** `InsertAdminAudit` is written in 5 places
  (`sales.audit`, `inventory` audit, `finance` GL delete, `auth/roles.go`,
  `auth/member_permissions.go`). Each helper also calls `feed.Record` with the mapped kind
  (`sale.record → sale.recorded`, `product.* → setup.product`, `inventory.* →
  setup.inventory`, …). Those sites make NO second call.
- **Explicit calls** (not audited today): permit types (create/update/delete), GL code
  create/update, finance settings, Stripe connect/disconnect/bank enable, harbor editor
  (moorings, restricted areas, mooring fields, harbors), harbor settings, depth/sonar/survey
  uploads, vessel types, profile fields, member deactivate/reactivate, admin user created,
  platform super-admin changes to a tenant (branding, domains, location — `platform` service,
  in the tenant's feed).
- **Catalog (initial):**
  - applications: `application.submitted` (incl. straight onto the waitlist; detail: fee),
    `application.issued` (in person), `application.status` (review started, approved, granted —
    detail `conditional` —, rejected, withdrawn by the resident or staff, waitlisted, offered,
    offer accepted/declined, proposed, proposal accepted/declined, info requested, back under
    review)
  - messages: `message.from_staff`, `message.from_resident`, `broadcast.sent`
  - permits: `permit.revoked`, `permit.renewed`, `permit.number_assigned`, `permit.expired`
    (system, minor), `permit.conditional_cleared` (system, minor)
  - payments: `payment.started` (minor), `checkout.cancelled` (minor), `payment.received`
    (online card, bank authorized, or recorded by staff — detail: method, channel, part
    payment), `payment.bank_cleared` (system, minor), `payment.bank_failed`, `refund.issued`,
    `refund.failed` (minor), `invoice.created`, `invoice.voided`, `invoice.emailed`,
    `charge.voided`
  - sales: `sale.recorded`, `sale.line_voided`, `sale.accounts_billed`
  - vessels: `vessel.added`, `vessel.updated`, `vessel.removed`, `insurance.added`,
    `insurance.updated`, `document.uploaded`, `document.removed`
  - people: `person.signed_in` (minor), `person.signed_up`, `person.account_created` (an
    unclaimed account from a visitor's apply or Issue a permit), `person.claimed` (password
    set), `person.profile_updated`, `member.created`,
    `member.role`, `member.permissions`, `member.account`, `member.deactivated`,
    `member.reactivated`
  - email: `email.sent`, `email.delivered`, `email.opened`, `email.clicked`, `email.bounced`,
    `email.spam_complaint` (all minor)
  - setup: `setup.*` from audited staff changes (products, permit types, GL codes, finance
    settings, inventory, harbor editor: moorings/areas/fields/harbors, settings, surveys)
  - system (all minor): `system.waitlist_offer`, `system.expiry_sweep` (one row per sweep that
    changed something), `system.stripe_account` (a Stripe account state change from the v2
    webhook), `system.survey_ingest` (finished or failed)
  - **exempt** (not in the feed): announcement read, broadcast per-recipient deliveries (the
    broadcast row carries the counts), document downloads.
- Vessels, insurance and documents are global: their row goes to the municipality of the
  request (the tenant host). A sign-in at the apex has no tenant and is not recorded.

## API

`GET /admin/activity` (`RequireAdmin`) query: `since` (date-time; live polling: rows with
`recorded_at >= since`, ordered by `(recorded_at, id)`, up to 500) + `sinceKey` (the
continuation `"<recorded_at>|<id>"` returned as `nextSinceKey` when more rows remain; the
read then returns rows after that key). Each poll cycle starts at (newest `recorded_at` seen −
5 minutes) and reads pages until `nextSinceKey` is absent, so a burst (a broadcast to 1,000
people) never stalls the feed; the client drops ids it already has. `before` (int64; older page), `from`/`to` (ISO date-times),
`person` (uuid; actor OR subject), `vessel` (uuid), `categories` (comma list), `q` (text,
≤ 100, matches summary + names), `minor` (bool, default true), `order` (`newest|oldest`,
default newest), `limit` (1–200, default 50). → `ActivityFeed {items: [ActivityItem],
latestRecordedAt, nextBefore?}`. `ActivityItem` = the row's public fields (no tenant id).
Bad values → 400 `ErrorResponse` with `field`. Apex → 404. Also `GET /admin/activity/counts`
with the same filters (minus paging) → `{category: count}` for the chips.

## Web (`web/src/activity/`)

- `/admin/activity` "Live activity" (`usePageTitle`), in the Work group after Issue a permit
  and Sell (`navLinks.ts`), webui `routeTable` entry.
- Header: "● Live" (pulsing) while polling; "Paused — 12 new · Show" when scrolled down from
  the top, viewing a past range, or the tab is hidden (`document.visibilityState`).
- Filters (kept in the URL query so a view can be bookmarked or shared): range (Today ·
  Yesterday · Last 7 days · Custom from/to with time), category chips with counts, person
  (the shared `people/CustomerPicker` search), vessel (a picker over `GET /admin/vessels`,
  which lists only vessels used here; a click on a vessel name in a row sets the filter by its
  id even when the picker does not list it),
  text search (debounced), "Hide minor", newest/oldest.
- List: day headings ("Today", "Yesterday", "Wed, Oct 7"); each row: time, category icon/color,
  the sentence with the actor and subject names linked to `/admin/users/{id}` and the vessel
  name linked to the vessel filter, and an "Open" link to `link`. Minor rows use the same text
  size, a slightly lighter text color, and one line. New rows: a 2-second highlight. "Load older" at the bottom (`before`).
- Pure helpers (`activity/feedState.ts`): merge new items without duplicates, day grouping,
  query ↔ filter mapping — unit-tested.

## Tests

- Migration 0083 up/down, RLS isolation, the backfill from each source table.
- `feed` package: unknown kind refused; name fill-in; catalog sanity (every kind has a
  category and prominence; categories valid).
- e2e walk-through (`activity_feed_e2e_test.go`): anonymous apply → admin message → resident
  reply → grant (invoice created) → card payment (fake provider) → refund → counter sale on
  account → bill accounts → vessel added → sign-in → email opened (webhook) → expiry sweep.
  Each step adds the expected kind with the expected prominence, actor, subject and link.
  Filters: person (actor or subject), vessel, categories, minor=false, from/to, q, before
  paging, `since` returning a row whose id is LOWER than one already returned (an
  out-of-order commit: two transactions, the first commits last); more than 500 rows recorded
  inside the window and a row written after them still arrives through `nextSinceKey`; resident 403; apex 404; another tenant sees nothing.
- A coverage check: a Go test lists every catalog kind and fails if a kind is never written
  by the walk-through or a listed exemption (so a new kind without a test is noticed).
- Web: `activity/LiveActivity.test.tsx` (MSW: first page, a poll that adds items at the top
  with highlight, filters change the query, pause when scrolled + "Show N new", minor hidden),
  `feedState.test.ts`, nav entry.

## Out of scope

Server-sent events / websockets; notifications or sounds; per-admin saved views; staff-only
internal messages and photo uploads (future features that must add their kinds here).
