# Live Activity Feed — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A harbormaster page that shows every interaction in the municipality as it happens, filterable by day/time, person, vessel and category, with major and minor (muted) rows.

**Architecture:** One tenant-scoped `activity_feed` table (migration 0083). A `internal/feed` package writes rows through `feed.Record` inside the caller's tenant transaction (or `RecordNow` for the few writes with no request-tenant tx). `GET /admin/activity` reads with filters, `before` paging and an overlapping `since` live window with a continuation key. The web page polls every 5 s and merges by id.

**Spec:** `docs/superpowers/specs/2026-10-09-live-activity-feed-design.md` — READ IT FIRST; every rule there applies (catalog, prominence, backfill mapping, RecordNow scope, polling semantics). Background: CLAUDE.md conventions (#1 OpenAPI first, #2 sqlc, #3 RLS, #9 ErrorResponse, #11 audit, #13 page title, #17 tests, #20 admin URLs).

**Tech/commands/rules:**
- OpenAPI first, then `PATH=$(go env GOPATH)/bin:$PATH make generate`; SQL in `backend/queries/*.sql` + `cd backend && sqlc generate`; new migration added to `backend/sqlc.yaml` schema list.
- Backend tests on this Mac: `HARBOR_TEST_DATABASE_URL='postgres://arelenglish@localhost:5433/postgres?sslmode=disable' go test ./internal/<pkg> -count=1`; full suite `go test ./... -count=1 -p 2 -timeout 1500s`.
- Web: `pnpm --filter web test`, `pnpm --filter web build` (MSW + RTL integration tests; `web/src/test/server.ts` has defaults; unhandled requests error).
- Simplified Technical English in comments, docs and commit messages. Commit after each task (attribution line `Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`). Do not push.

---

### Task 1: Table, feed package, migration test

**Files:**
- Create: `backend/migrations/0083_activity_feed.up.sql`, `0083_activity_feed.down.sql`
- Modify: `backend/sqlc.yaml` (add 0083)
- Create: `backend/queries/activity.sql`
- Create: `backend/internal/feed/{kinds.go,feed.go,service.go,feed_test.go}`
- Create: `backend/internal/db/migrate_activity_feed_test.go`

- [ ] Migration up: the table exactly as the spec's Data section (columns, CHECKs on `category`, `prominence`, `actor_kind`; composite FKs `(tenant_id, actor_user_id)` and `(tenant_id, subject_user_id)` → `users (tenant_id, id) ON DELETE SET NULL (col)`; indexes; RLS ENABLE + FORCE + `tenant_isolation` policy copied from 0078's pattern; GRANT is automatic via 0005 default privileges — check an existing recent migration such as `0082_products_sales.up.sql` and copy its RLS block).
- [ ] Backfill in the up migration, per the spec's Backfill list, ONE `INSERT … SELECT … ORDER BY <time>` per source (so ids follow time), `recorded_at = occurred_at`. Compose summaries in SQL with plain sentences (e.g. `'Jane Doe applied for a Kayak rack permit'`, `'Paid $50.00 by card'` using `to_char(amount/100.0,'FM999,999,990.00')`). Links: application/permit → `/admin/permits/<application id>`; invoice → `/admin/invoices/<id>`; sale → `/admin/users/<customer>`; broadcast → `/admin/messages/<id>`. Before writing each INSERT, read the source table's real columns in its migration (`permit_application_events` 0017/0025, `application_messages` 0037, `payments` 0063/0064/0069/0071, `payment_refunds` 0064, `sales` 0082, `broadcasts` 0078, `email_messages`/`email_events` 0057/0077, `admin_audit_log` 0078).
- [ ] Down: `DROP TABLE activity_feed;`.
- [ ] Migration test (pattern: `backend/internal/db/migrate_products_sales_test.go`): up on an empty DB; insert a tenant + member + one row; RLS: another tenant's setting sees 0 rows; FK refuses another tenant's user id; backfill: seed one application event, one message, one succeeded payment, one refunded payment WITH a succeeded `payment_refunds` row (expect exactly ONE `refund.issued`), one sale, one email event, then run the backfill (migrate down to 0082, insert, migrate up) and assert kinds/counts/`recorded_at = occurred_at`; down drops the table.
- [ ] `kinds.go`: `type Kind struct{ Category, Prominence string }` and `var Kinds = map[string]Kind{…}` with EVERY kind in the spec's catalog (setup kinds explicit: `setup.product`, `setup.inventory`, `setup.permit_type`, `setup.gl_code`, `setup.finance`, `setup.stripe`, `setup.harbor`, `setup.survey`, `setup.vessel_type`, `setup.profile_fields`, `setup.municipality`), plus `var Exempt = []string{…}` documenting the exemptions.
- [ ] `feed.go`: `Event` struct (spec), `Record(ctx, q *gen.Queries, tid uuid.UUID, e Event) error` — unknown kind → error; fills missing names (`FeedMemberName` query: membership → identity display_name → email); system actor name "System"; writes via `InsertActivity`. `service.go`: `Service{store}` + `RecordNow(ctx, tid, e)` (own `WithTenantTx`, logs errors). `actorFromIdentity` helper used by handlers (staff/resident by role, membership id or nil, display name).
- [ ] Queries `activity.sql`: `InsertActivity`, `FeedMemberName`, `ListActivity` (filters as `sqlc.narg`: from, to, person (actor OR subject), vessel, categories `text[]`, q (ILIKE on summary/actor_name/subject_name/vessel_name), include_minor, before id, order asc/desc via two queries `ListActivityNewest`/`ListActivityOldest`, limit), `ListActivitySince` (recorded_at/id key, limit), `CountActivityByCategory`.
- [ ] `feed_test.go` (DB-backed): unknown kind refused; name fill-in for member, super-admin (nil id, name given), system; catalog sanity (valid category/prominence for all kinds).
- [ ] Run tests, commit `feat(feed): activity_feed table and the feed package`.

### Task 2: Read API

**Files:** `openapi/openapi.yaml`, `backend/internal/api/activity_handlers.go`, `router.go`, `backend/internal/feed/read.go`, `backend/internal/api/activity_feed_read_e2e_test.go`

- [ ] OpenAPI: `GET /admin/activity` (params per spec: since, sinceKey, before, from, to, tz not needed (date-times), person, vessel, categories, q, minor, order, limit) → `ActivityFeed {items: [ActivityItem], latestRecordedAt, nextBefore?, nextSinceKey?}`; `ActivityItem {id (int64), occurredAt, recordedAt, kind, category, prominence, actorKind, actorUserId?, actorName, subjectUserId?, subjectName, vesselId?, vesselName, applicationId?, permitId?, invoiceId?, summary, link, detail}`; `GET /admin/activity/counts` → `{counts: {category: int}}`. 400 `ErrorResponse`, 401, 403, 404. `make generate`.
- [ ] `feed/read.go`: `List(ctx, tid, Filter) (Page, error)` and `Counts`. Validation errors → `feed.Error{Field, Message}` (bad category, q > 100, limit out of 1–200, malformed sinceKey, from > to).
- [ ] Handlers under `RequireAdmin` (apex → 404 like other tenant admin routes); map errors to `ErrorResponse`.
- [ ] e2e: insert rows directly with `feed.Record` across two tenants; assert: newest first, oldest order, `before` paging, person matches actor OR subject, vessel, categories, minor=false hides minor, from/to, q; `since` returns a LOWER id written after a higher one (two txs: open tx A, insert; tx B insert+commit; commit A; then since read contains both); 501 rows in the window → first page + `nextSinceKey`, second page gets the rest and a later row; resident 403; other tenant isolated; counts.
- [ ] Commit `feat(feed): the admin activity read API`.

### Task 3: Write sites — applications, permits, messages, billing, sales

**Files:** `backend/internal/applications/*.go` (submit.go/service.go transition, messages, issue.go, revoke.go, renewal.go, assign_number.go, expiration.go, waitlist.go offers), `backend/internal/billing/*.go` (invoice create/void/record payment, per-charge payment/void), `backend/internal/applications/invoices.go`/send paths (`invoice.emailed`), `backend/internal/sales/sales.go` (`audit` → feed mapping), `backend/internal/messaging` (broadcast.sent).

- [ ] Thread `*feed.Service` / call `feed.Record(ctx, q, tid, …)` inside each existing tenant tx. Actor info: the services already receive actor ids/kinds (`actorKind`, admin id); use `feed` name fill-in. Subject = the applicant/holder. Vessel = the application's `vessel_id` + snapshot name where known. Link = admin URL (`/admin/permits/<application id>` or permit number; `/admin/invoices/<id>`; `/admin/users/<id>`).
- [ ] Summaries in plain words, e.g. "Jane Doe applied for a Kayak rack permit", "Pat Lee approved Jane Doe's Mooring permit (M-104)", "Jane Doe wrote: “Can I move…”" (first 120 chars of a message), "Bob sold Jane Doe Ice × 2 ($10.00) on account", "Billed 4 account invoices ($182.50)".
- [ ] `sales.audit` maps its action to a kind and calls `feed.Record` in the same tx (`product.* → setup.product`, `sale.record → sale.recorded`, `sale.void_line → sale.line_voided`, `sale.bill_accounts → sale.accounts_billed`, `member.account → member.account`); no second call at the sites.
- [ ] Commit `feat(feed): record applications, permits, messages, billing and sales`.

### Task 4: Write sites — payments, email, people, vessels, setup, system

**Files:** `backend/internal/finance/*.go` (checkout start/cancel, SettleCheckout paid/processing/cleared, FailAsyncPayment, applyRefundTx/restore, Stripe v2 account refresh, connect/disconnect/bank enable, settings, GL create/update/delete), `backend/internal/applications/tracking.go` (`email.sent` where `email_messages` is inserted; `RecordProviderEmailEvent` → `email.*`), `backend/internal/api/auth_handlers.go` + accept handoff + SetPassword (`person.signed_in` via RecordNow at a tenant host), `backend/internal/auth/*` (signup, claim, account created, roles.go, member_permissions.go audit mapping, deactivate/reactivate, admin create), `backend/internal/api/vessel_handlers.go` + `documents` handlers + profile save (RecordNow with the request tenant, after success), setup handlers (permit types, harbor editor, harbor settings, surveys + ingest worker completion, vessel types, profile fields, inventory audit mapping, platform tenant changes into the tenant's feed), expiration sweep/waitlist system rows.

- [ ] Same rules as Task 3. Minor kinds per catalog. Sign-in: only when a tenant is resolved; identity without membership → actor nil + name.
- [ ] `backend/internal/api/activity_feed_e2e_test.go`: the walk-through from the spec (anonymous apply → staff message → resident reply → grant → card payment via FakeProvider → refund → sale on account → bill accounts → vessel added → sign-in → email opened via the Postmark webhook → expiry sweep), asserting kind, prominence, actor, subject, link for each step; plus a **coverage test** that every kind in `feed.Kinds` was written by the walk-through or is listed in a `notCovered` map with a reason (start the map honestly; keep it short).
- [ ] Commit `feat(feed): record payments, email, people, vessels, setup and system actions`.

### Task 5: Web page

**Files:** `web/src/activity/{LiveActivity.tsx,feedState.ts,feedState.test.ts,LiveActivity.test.tsx,ActivityRow.tsx,ActivityFilters.tsx}`, `web/src/App.tsx`, `web/src/nav/navLinks.ts` (after Sell: `{ to: "/admin/activity", label: "Live activity" }`), `backend/internal/webui/embed.go` routeTable (`admin/activity` → "Live activity"), `web/src/test/server.ts` defaults.

- [ ] `feedState.ts` (pure, tested): `mergeNew(items, incoming)` (dedupe by id, keep order by id per `order`), `groupByDay(items, now)` → headings "Today"/"Yesterday"/"Wed, Oct 7", `filtersToQuery`/`queryToFilters` (URL ↔ filter), `windowStart(latestRecordedAt)` (− 5 min), category labels/colors/icons.
- [ ] `LiveActivity.tsx`: `usePageTitle("Live activity")`; filters in the URL; first load `GET /admin/activity` + counts; live poll every 5 s from `windowStart` paging through `nextSinceKey`; pause when scrolled > 80 px from the top, a past range is chosen, or `document.visibilityState === "hidden"`, showing "Paused — N new · Show"; "● Live" pulse otherwise; new rows highlighted 2 s; "Load older" with `before`. Person filter with `people/CustomerPicker` (`CustomerSearch`), vessel picker from `GET /admin/vessels` plus click-to-filter on a row's vessel name. Minor rows small/gray.
- [ ] Tests (MSW, fake timers only around the poll): first page renders day groups + major/minor styles; a poll adds a new item at the top with highlight; a category chip and "Hide minor" change the request query; scrolled → paused with "1 new · Show"; person filter sets `person=`; nav entry in `nav/AppLayout.test.tsx`.
- [ ] Commit `feat(feed): the Live activity page`.

### Task 6: Docs, gate, push

- [ ] CLAUDE.md: new convention **#21** ("Every interaction goes in the live feed": a new kind of interaction calls `feed.Record` (or `RecordNow` where the spec allows) and is added to `feed.Kinds` + the walk-through/coverage test in the same change; example: future deputy photo uploads); a "Live activity feed" section (table, package, API, page, polling semantics, backfill, tests); the Work group list in convention #20; Architecture adds `internal/feed`.
- [ ] Full backend suite (`-p 2`), web test + build. Push `staging`; watch the deploy; smoke `/admin/activity` (401 unauthenticated) and the page title.
