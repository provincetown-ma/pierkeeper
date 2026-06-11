# Consolidated HM application-review view — implementation plan

> REQUIRED SUB-SKILL: superpowers:subagent-driven-development. TDD; checkbox steps.

**Goal:** One consolidated `/admin/applications/:id` page (all permit types) where the HM sees everything about an application (applicant, full vessel + insurance, custom answers, submission date, activity history, a two-way message thread) and can act in every way (start review, request info, propose, approve, reject, waitlist, grant, revoke). New `awaiting_applicant` status + an HM↔applicant message thread.

**Spec:** `docs/superpowers/specs/2026-06-11-application-detail-design.md`

**Setup:** `export HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable"`; `export PATH="$(go env GOPATH)/bin:$PATH"`; `make generate` from repo ROOT. Latest migration = 0036 → new = **0037**.

**Key anchors (from the audit/spec-review):**
- State machine: `backend/internal/applications/statemachine.go` — the `allowed` map (~lines 25-32), status consts. `CanTransition` is a pure map lookup. NO Go/OpenAPI status enum; validation = the map + the DB CHECK.
- `permit_applications_status_check` CHECK constraint exists; `0026_waitlists.{up,down}.sql` is the DROP/recreate precedent (down rewrites orphaned rows first).
- `permit_application_events` (0017): from_status, to_status, actor_user_id, actor_kind, note, created_at — written on every transition; NO read query exists yet.
- System-actor event pattern: `InsertApplicationEvent` with NULL actor + `actor_kind='system'` (see `waitlist.go`/`revoke.go`).
- Owner-scoping for applicant endpoints: service-layer `requireOwner` (`service.go:~636`, `app.UserID != userID → ErrNotOwner` → 403), as in `Withdraw`/`Decline`.
- `GET /admin/applications/{id}` currently returns `QueueApplication` (same as the list) via `Service.Get`/`Service.Queue` → `toAPIQueueApp`. Queue list keeps that; detail switches to `AdminApplicationDetail`.
- Admin queries JOIN only users + permit_types (`backend/queries/applications.sql` `GetApplicationForAdmin` ~88-99, `ListApplicationsForQueue` ~63-72). `vessel_id` (0034) links the full vessel; `GetVesselForUser` (vessels.sql ~71) JOINs vessel_types + user filter — the admin variant drops the user filter.
- Emails: `notifyAdmins` + `sendStatus`/`sendRendered` + per-tenant branding in `backend/internal/applications/email.go`.
- Web: `web/src/pages/AdminApplications.tsx` (queue; links to workspace mooring-only + inline-grants non-mooring), `web/src/pages/ApplicationWorkspace.tsx` (mooring map + create-once map), `web/src/pages/MyApplications.tsx` (applicant). Route `/admin/applications/:id` already wired in `App.tsx`.

---

# Phase 1 — Backend rich read + contract

**Gate:** `go test ./...` + `make generate` clean.

### Task 1.1: `GetVesselForAdmin` query + events read query
- `backend/queries/vessels.sql`: add `GetVesselForAdmin :one` — mirror `GetVesselForUser` (JOIN vessel_types for type_name) but **drop the `AND v.user_id = $2`** (RLS scopes to tenant; admin reads any user's vessel in the tenant). Returns the same columns as `GetVesselForUser`.
- `backend/queries/applications.sql`: add `ListApplicationEvents :many` — `SELECT e.from_status, e.to_status, e.actor_kind, e.note, e.created_at, u.email AS actor_email, u.display_name AS actor_name FROM permit_application_events e LEFT JOIN users u ON u.id = e.actor_user_id WHERE e.application_id = $1 ORDER BY e.created_at`. Also confirm `GetApplicationForAdmin` selects `user_id`, `created_at`, `vessel_id` (add to the SELECT if missing — needed for the detail).
- Regenerate sqlc. Test: a small `go test` that the queries generate + a unit confirming `GetVesselForAdmin` reads another user's vessel within the tenant (RLS-scoped) — extend an existing vessels/applications test against real PostGIS.
- Commit `feat(applications): admin vessel read + application-events read query`.

### Task 1.2: `Service.GetDetail` + `AdminApplicationDetail` DTO + contract
- `backend/internal/applications/service.go`: add `GetDetail(ctx, tenantID, appID) (AdminApplicationDetail, error)` — one `WithTenantTx`: load the application (`GetApplicationForAdmin`), the applicant (`users` — already JOINed; expose userId, displayName, email, phone[app.applicant_phone], accountStatus, emailVerified, account createdAt — may need a `GetUserAccount`/extend the join), the full vessel via `GetVesselForAdmin(app.vessel_id)` when set (+ its insurance via the existing insurance get by id — add `GetInsurancePolicyByID`/reuse `GetInsurancePolicy`), the events (`ListApplicationEvents`), and the messages (Phase 2 — leave `messages: []` here, filled in 1.2 stub or 2.x; for Phase 1 return empty messages). Build the DTO.
- DTO `AdminApplicationDetail`: application fields (id, kind, status, note, createdAt, permitTypeName, permitNumber, fieldValues, point, proposedPoint, mooringId, waitlist pos/size) + `applicant{userId,displayName,email,phone,accountStatus,emailVerified,createdAt}` + `vessel{...full + insurance{...}}|null` + `vesselSnapshot{name,type,loaFt,draftFt}` + `events[]` + `messages[]`.
- OpenAPI: new `AdminApplicationDetail`, `ApplicationEvent`, `ApplicationMessage`, `ApplicantSummary`, `AdminVesselFull`(or reuse Vessel + an insurance field) schemas. Change `GET /admin/applications/{id}` response → `AdminApplicationDetail` (BREAKING, intentional). Handler `GetApplicationDetail` → call `GetDetail`. `make generate`.
- Test (api e2e, real PostGIS): submit an application as a boater with a vessel (+ insurance) + a field value; as admin `GET /admin/applications/{id}` → 200 with applicant.userId/email/phone, the full vessel + insurance, fieldValues, createdAt, events (≥1: the submit). Non-admin → 403.
- Commit `feat(api): AdminApplicationDetail rich read (applicant + full vessel + insurance + events)`.

---

# Phase 2 — Messages + request-info + awaiting_applicant status

**Gate:** `go test ./...` + `make generate` clean.

### Task 2.1: Migration 0037 (messages table + status CHECK)
- `backend/migrations/0037_application_messages.up.sql`: create `application_messages` (id, tenant_id, application_id uuid REFERENCES permit_applications(id) ON DELETE CASCADE, author_user_id uuid NULL, author_role text CHECK (author_role IN ('hm','applicant','system')), body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()); index `(application_id, created_at)`; RLS ENABLE+FORCE + `tenant_isolation` policy. PLUS: DROP + recreate `permit_applications_status_check` to include `awaiting_applicant` (copy the existing constraint's status list from the latest migration that set it — find it, add the value).
- `.down.sql`: rewrite orphaned rows FIRST — `UPDATE permit_applications SET status='under_review' WHERE status='awaiting_applicant'`; same for `permit_application_events.from_status`/`to_status`; then DROP+recreate the narrower CHECK; then `DROP TABLE application_messages`. (Mirror `0026_waitlists.down.sql`.)
- Add 0037 to `sqlc.yaml` schema list.
- Test `backend/internal/db/migrate_messages_test.go`: table + RLS forced; the CHECK accepts `awaiting_applicant`; down-reversibility (incl. the orphan rewrite — insert an awaiting_applicant row, step down, assert it became under_review + table gone).
- Commit.

### Task 2.2: State machine + message/request-info service + endpoints + emails
- `statemachine.go`: add `StatusAwaitingApplicant = "awaiting_applicant"`; add map entries (submitted/under_review → awaiting_applicant; awaiting_applicant → under_review/approved/rejected/waitlisted/withdrawn). Unit-test the new legal/illegal transitions.
- Queries (`applications.sql`): `InsertApplicationMessage :one`, `ListApplicationMessages :many` (by application_id, ordered) — fill the detail's `messages[]` (update `GetDetail` to load them) + the applicant read.
- Service: `PostAdminMessage(ctx, tid, appID, adminUserID, body)` (insert hm message → email applicant best-effort); `RequestInfo(ctx, tid, appID, adminUserID, body)` (one tx: insert hm message + transition → awaiting_applicant [event] + email applicant "needs more info"); `PostApplicantMessage(ctx, tid, appID, userID, body)` (requireOwner → ErrNotOwner; insert applicant message; if status==awaiting_applicant → transition → under_review [system actor] + notifyAdmins; email admins). `ListMessagesForOwner(ctx, tid, appID, userID)` (requireOwner). Reuse the email helpers (`notifyAdmins`, an applicant-message email; per-tenant branding).
- OpenAPI: `POST /admin/applications/{id}/messages`, `POST /admin/applications/{id}/request-info`, `POST /applications/{id}/messages`, `GET /applications/{id}/messages` (bodies `{body:string}`; responses `ApplicationMessage` / `[ApplicationMessage]`). Handlers (admin under RequireAdmin; applicant under RequireTenant+RequireAuth). `make generate`.
- Test (api e2e): HM request-info → app=awaiting_applicant + a message + (LogMailer) applicant emailed; applicant GET messages (owner 200, non-owner 403); applicant POST reply → app back to under_review + an event(system) + a message; HM plain message → stored + applicant emailed. State-machine unit tests.
- Commit `feat(applications): HM<->applicant message thread + request-info + awaiting_applicant status`.

---

# Phase 3 — Consolidated admin detail page (web)

**Gate:** `pnpm --filter web test` + `build`.

### Task 3.1: The page
- Rewrite `web/src/pages/ApplicationWorkspace.tsx` (or new `ApplicationDetail.tsx` routed at `/admin/applications/:id`) into the consolidated page consuming `GET /admin/applications/{id}` (`AdminApplicationDetail`). Sections (spec §2): Header (type/status/submitted-date/applicant + action bar); Applicant (name/email/phone/account status + `<Link to="/admin/users/{userId}">`); Vessel (full vessel fields + insurance + Expired badge; fallback to snapshot when no vessel); Application (kind, labeled field answers [resolve via the permit-type fields map as the queue does — never raw UUID], note, permit #); Placement (mooring kind only — the existing map workspace mechanics: draggable proposed pin + validity + depth; keep the create-once map); Correspondence (the messages thread + compose box + "Request info" button → `POST .../request-info`, plain send → `POST .../messages`); History (the events timeline).
- Action bar (status- + type-aware): the existing transition calls (start-review/approve/reject/propose/assign/waitlist/grant/revoke) + request-info. Non-mooring grant happens here (permit # input + grant) — no more inline grant on the queue.
- Reuse `StatusBadge`, `Card`, formErrors, flash. usePageTitle.
- Test (Vitest+MSW): mock the detail → all sections render (applicant link, full vessel + insurance + expired badge, labeled answers, thread, history); request-info posts + refetches; a non-mooring app renders without the map; the action bar shows the right buttons per status. (Map = jsdom carve-out.)
- Commit.

### Task 3.2: Queue → detail link + remove inline grant + awaiting badge
- `web/src/pages/AdminApplications.tsx`: every row links to `/admin/applications/{id}` (not mooring-only); remove the inline-grant (`InlineGrant`); add the `awaiting_applicant` `StatusBadge`. The submission/notify email already links to the queue; optionally deep-link to the detail (backend email change is Phase 2 if trivial, else leave).
- Test: queue rows link for all types; awaiting badge shows. Commit.

---

# Phase 4 — Applicant thread (web)

**Gate:** `pnpm --filter web test` + `build`.

### Task 4.1: `MyApplications.tsx` thread + reply
- Each application shows its message thread (from the embed in `ListMyApplications`, or fetch `GET /applications/{id}/messages`) + a reply box (`POST /applications/{id}/messages`). Highlight `awaiting_applicant` apps ("The harbormaster requested more information — reply below"). Keep the existing offer/proposal/withdraw UI.
- Test (MSW): an awaiting_applicant app shows the highlight + thread; replying posts + refetches.
- Commit.

---

# Phase 5 — Docs + final gate
- CLAUDE.md: the consolidated application view, the messaging/awaiting-applicant model, the new endpoints + status, migration 0037. README if needed.
- Full gate: `go test ./...` + `pnpm --filter web test` + `build` + clean `make generate`. Final whole-branch review → merge → deploy → verify.

## DoD
Per spec §14: the HM opens any application and sees everything in one organized page + can act in every way incl. request-info (→ applicant emailed, queue shows "awaiting applicant", applicant replies in-app → back to under review); applicant sees + answers the thread; tests cover the read assembly, messages/request-info/status flow, events read, and web; full gate passes; CLAUDE.md updated.
