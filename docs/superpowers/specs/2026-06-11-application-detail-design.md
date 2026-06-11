# Consolidated HM application-review view — design

**Date:** 2026-06-11
**Status:** Design (approved to write spec)
**Builds on:** the applications lifecycle (`internal/applications` — state machine, `permit_applications`,
`permit_application_events`, the queue `GET /admin/applications` + mooring workspace
`ApplicationWorkspace.tsx`), the vessels feature (the full `vessels` row + `vessel_id` link on the
application, insurance policies + `GET /admin/users/{id}/insurance`), and the email system (`internal/email`).

## 1. Summary

Today the HM's view of a submitted application is thin and scattered: a queue row (snapshot vessel string
+ custom answers) and a mooring-only map workspace that doesn't even show the custom answers; the rich
applicant data (full vessel, insurance, account) lives on an unlinked user page; the submission timestamp,
the linked vessel, and the audit history are captured but never surfaced. (See the audit, this date.)

This delivers **one consolidated application-detail page** — the HM's command center for a single
application — for **every permit type** (the mooring map becomes a panel, not a separate page). It shows
**everything relevant** about the application, the applicant, their vessel + insurance, and the full
activity history, and lets the HM **act in any way**: start review, **request more information** (a two-way
message thread with the applicant), propose a change (moorings), approve, reject, waitlist, grant, revoke.
A new **"awaiting applicant"** status makes "blocked on the boater" visible in the queue.

## 2. The consolidated page (`/admin/applications/:id`, all permit types)

Replaces the mooring-only `ApplicationWorkspace` AND the non-mooring inline-grant. Sections:

1. **Header** — permit type · `StatusBadge` · **submitted date** · applicant name; the primary action bar.
2. **Applicant** — name, email, phone, account status (active/deactivated) + email-verified; a **link to
   their full user page** (`/admin/users/{userId}`).
3. **Vessel** — when the application links a `vessel_id`, the **full vessel**: name, type, LOA, **draft**,
   beam, registration #, town-permit #, commercial flag (the `field_values` rendered by the vessel type's
   schema labels) + the **insurance policy** inline (insured name, provider, policy #, effective–expiry +
   an **Expired** badge). When there's no `vessel_id` (anonymous/free-text apply), fall back to the
   snapshot strings (vessel_name/type/loa) with a note that it's unlinked.
4. **Application details** — kind, the custom **field answers properly labeled** (resolved by the permit
   type's field schema; never a raw UUID — see §6), note, permit number, requested/proposed location text.
5. **Placement** (mooring permit type only) — the existing map workspace (draggable proposed pin, live
   validity incl. depth/too-shallow, the swing circle), unchanged mechanics, embedded as a panel.
6. **Correspondence** — the **message thread** (§4): the HM↔applicant back-and-forth, newest last, each
   message labeled by author (HM / applicant) + timestamp, with a compose box + a **"Request info"** affordance.
7. **History** — the **event timeline** (§5/§7): every status transition with actor + when + any note.

**Action bar (status- + type-aware, all in one place):** Start review · **Request info** · Propose
(moorings, on the map) · Approve · Reject · Waitlist · Grant (permit # input; non-mooring inline here,
moorings via the map "assign") · (granted →) Revoke. Each maps to the existing transition endpoints + the
new request-info/message endpoints. Buttons show only for legal transitions from the current status.

## 3. Backend — the rich detail read

`GET /admin/applications/{id}` returns a new richer **`AdminApplicationDetail`** (the queue keeps its
lighter `QueueApplication`). Assembled in one `Service.GetDetail(tenantID, appID)` (admin, RLS-scoped):

- **application:** id, kind, status, note, createdAt, permitTypeName, permitNumber, fieldValues, point,
  proposedPoint, proposedPermitNumber, mooringId, mooringFieldId, permitSpotId, waitlistPosition/size.
- **applicant:** userId, displayName, email, phone, accountStatus, emailVerified, account createdAt
  (JOIN `users`; phone is the application's `applicant_phone`).
- **vessel:** when `vessel_id` is set, the full vessel via a holder-agnostic admin read
  (`GetVesselForAdmin(vesselId)` — **mirrors `GetVesselForUser`'s `JOIN vessel_types` for the type name
  but DROPS the `AND v.user_id = $2` clause**; safe because `vessels` + `insurance_policies` are
  `FORCE ROW LEVEL SECURITY` with the `tenant_isolation` policy and the app runs as non-superuser
  `harbor_app`, so `WithTenantTx` scopes the read to the tenant — an intra-tenant admin read of another
  user's vessel is the intended behavior, no user filter needed):
  name, typeName, lengthFt, commercial, fieldValues (registration/town-permit/draft/beam/etc.),
  insurancePolicyId → the linked **insurance policy** (insuredName, provider, policyNumber, effective,
  expiry). `vesselSnapshot` (name/type/loaFt/draftFt from the application columns) always included as the
  fallback/what-was-submitted.
- **events:** the status-history timeline (§7).
- **messages:** the correspondence thread (§4).

The detail endpoint embeds events + messages (read-once); posting a message refetches the detail. The
underlying service does several reads in one `WithTenantTx` (application + user + vessel + insurance +
events + messages). New queries in `queries/applications.sql` (+ a `GetVesselForAdmin` in `queries/vessels.sql`).

## 4. Correspondence — the two-way message thread

- **Table `application_messages`** (tenant-scoped, RLS forced): `id, tenant_id, application_id (FK ON
  DELETE CASCADE), author_user_id uuid (nullable — null = system), author_role text CHECK (in
  ('hm','applicant','system')), body text NOT NULL, created_at`. Indexed `(application_id, created_at)`.
- **HM posts:** `POST /admin/applications/{id}/messages {body}` (`auth.RequireAdmin`) → inserts a message
  (`author_role='hm'`, author = the admin), **emails the applicant** (the message body + a link to their
  applications page). Returns the message.
- **Applicant posts:** `POST /applications/{id}/messages {body}` (`RequireTenant`+`RequireAuth`, owner-only
  → 403 otherwise) → inserts (`author_role='applicant'`), **emails the tenant's active admins**, and if the
  application is `awaiting_applicant`, **auto-transitions it back to `under_review`** (writes an event).
- **Read:** embedded in the admin detail (§3) and — owner-scoped — in the applicant's view. For the
  applicant, **embed messages in the existing `ListMyApplications` assembly** (already `WHERE a.user_id =
  $1`, owner-scoped by construction — avoids an N+1 of per-application fetches); a standalone owner-scoped
  `GET /applications/{id}/messages` exists only for post-reply refetch and **also runs `requireOwner` →
  403** (a boater must not read another applicant's thread by id, mirroring the `Withdraw`/`Decline`
  service-layer `requireOwner` check). A message is plain text (server escapes on render); no attachments in v1.

## 5. "Request info" + the `awaiting_applicant` status

- **New status `awaiting_applicant`** added to the state machine (`statemachine.go` — the `allowed`
  transition map is the single Go-side source of truth; there is **no Go status enum/whitelist and no
  OpenAPI status enum** — `status` is free-form `type: string` in the contract, validated only by (a) the
  `allowed` map and (b) the Postgres CHECK constraint, so 0037 + `statemachine.go` are the COMPLETE set of
  edits). Transitions (additive; a new const + two map entries, don't disturb the existing graph):
  `submitted`/`under_review` → `awaiting_applicant`; `awaiting_applicant` → `under_review` (applicant
  reply) / `approved` / `rejected` / `waitlisted` / `withdrawn` (the HM can still act directly). Every
  transition writes a `permit_application_events` row (as today).
- **Actor on the applicant-reply auto-transition:** the `awaiting_applicant → under_review` bounce-back
  (triggered when the applicant posts a message) is recorded with **`actor_kind='system'`** (NULL actor) —
  the *status change* is automatic (the boater posted a message, didn't click a transition), consistent
  with how the offer auto-advance is recorded (`waitlist.go`/`revoke.go` use the system actor). (The
  `transition` helper already takes `actorKind` as a param — a one-line call, no refactor.)
- **Request info action:** `POST /admin/applications/{id}/request-info {body}` (`auth.RequireAdmin`) →
  in one tx: insert an `application_messages` row (author=hm, the request text), transition the application
  to `awaiting_applicant` (event), and **email the applicant** ("The harbormaster needs more information: …
  Reply on your applications page"). This is the structured "request info" — distinct from a plain message
  (which doesn't change status).
- **Applicant reply clears it:** an applicant message (§4) on an `awaiting_applicant` application
  auto-returns it to `under_review` + notifies admins (so it re-enters the actionable queue).
- **Queue visibility:** `awaiting_applicant` gets its own `StatusBadge` (amber/"Awaiting applicant").
  **Product choice:** it is NOT added to the open-count "needs action" badge (`CountOpenApplications`
  counts submitted/under_review/proposed — leave that query unchanged). (Note `proposed` is also
  boater-blocked yet counted; we simply choose not to grow the needs-action count here — `awaiting_applicant`
  reads as "waiting on the boater." No change to `CountOpenApplications`.)

## 6. Field-answer labeling (fix the raw-UUID gap)

The consolidated page resolves `field_values` (keyed by field UUID) to labels via the permit type's field
schema. The detail response includes the permit type's `fields` (label + type per field id) — OR the page
reuses the existing flattened `Map<fieldId,{label,type}>` from `GET /admin/permit-types` (as the queue does
today). Render typed: booleans → Yes/No, dates → formatted, selects → the option label, never a bare UUID.
The mooring path now renders field answers too (it didn't before).

## 7. History — events read

- New query `ListApplicationEvents(application_id)` → ordered events: from_status, to_status, actor
  (resolve `actor_user_id` → email/name when present; `actor_kind='system'` → "system"), note, created_at.
  Embedded in the admin detail. A read-only timeline; no new writes (events are already written on every
  transition). This is the audit trail the municipal product (convention #11) records but never showed.

## 8. Applicant side (`MyApplications.tsx`)

- Each application shows the **correspondence thread** + a **reply box** (`POST
  /applications/{id}/messages`). An `awaiting_applicant` application is highlighted ("The harbormaster
  requested more information — reply below") so the boater knows the ball is in their court.
- The request-info + message emails link here. The existing counter-proposal / offer / withdraw UI stays.

## 9. Queue + notifications

- **Every queue row links to `/admin/applications/{id}`** (not just moorings); the non-mooring inline-grant
  is removed (grant happens on the detail page). The `awaiting_applicant` badge shows in the queue.
- The submission notification email (to admins) already links to the queue — additionally deep-link to the
  application detail (`/admin/applications/{id}`). The new request-info + message emails are best-effort,
  branded per-municipality (the existing `Mailer`/`internal/email` path).

## 10. Data model / migrations (next: 0037)

- **`application_messages`** table (§4) — tenant-scoped, RLS `ENABLE`+`FORCE`, `tenant_isolation` policy.
- The `awaiting_applicant` status goes in the existing `status` column, which HAS a
  `permit_applications_status_check` CHECK constraint. **Migration 0037 (UP)** DROPs + recreates it to
  include `awaiting_applicant` (exactly mirroring 0026, which added `waitlisted`/`offered`). **Migration
  0037 (DOWN)** must, BEFORE recreating the narrower CHECK, **rewrite any orphaned rows out of the removed
  status** — `UPDATE permit_applications SET status='under_review' WHERE status='awaiting_applicant'` AND
  the same for `permit_application_events.from_status`/`to_status` (mirroring `0026_*.down.sql` exactly) —
  or the down migration fails under real data. The down also drops `application_messages` (its FK is
  `ON DELETE CASCADE` on application delete, unrelated to status).
- No change to `permit_applications` columns (all the data already exists); the work is read-layer + the
  messages table + the new status. **Latest migration is 0036 → this is 0037.**

## 11. Contract (OpenAPI, additive)

- New **`AdminApplicationDetail`** schema (application + applicant + vessel + insurance + events[] +
  messages[]) for `GET /admin/applications/{id}`. **This is a BREAKING response-shape change** to that
  existing path (it currently returns `QueueApplication`, same as the list) — intentional + absorbed by the
  simultaneous web detail-page rewrite (a new `Service.GetDetail` backs it; the queue list keeps
  `Service.Queue`/`QueueApplication` unchanged). The new message/request-info *paths* below are purely
  additive.
- **`ApplicationMessage`** schema (id, authorRole, authorName, body, createdAt) + **`ApplicationEvent`**
  (fromStatus, toStatus, actorName, actorKind, note, createdAt).
- New paths: `POST /admin/applications/{id}/messages`, `POST /admin/applications/{id}/request-info`,
  `POST /applications/{id}/messages`, `GET /applications/{id}/messages`. Bodies: `{ body: string }`.
- `awaiting_applicant` is a new value of the free-form `status` string — there is **no OpenAPI status enum
  to update** (status is `type: string`); the only enumerated validation is the DB CHECK (§10). Regenerate
  both ends.

## 12. Out of scope / future

- Message attachments/files; rich text; read-receipts/unread counts; real-time updates (poll/refetch only).
- Internal HM-only notes (all messages here are HM↔applicant; an internal-notes channel is a future add).
- Reworking the queue's information density beyond adding the badge + the detail link.
- Bulk actions; SLA timers on `awaiting_applicant`.

## 13. Testing (convention #17)

- **Backend (Go, real PostGIS):** migration 0037 (messages table + RLS + the status CHECK update +
  down-reversibility); the rich `GetDetail` (application + applicant + full vessel + insurance + events +
  messages assembled, RLS-scoped, admin-only → 403 for non-admin); the message endpoints (HM post → applicant
  email + stored; applicant post → owner-only 403 for non-owner, admins emailed, `awaiting_applicant` →
  `under_review` auto-transition + event); `request-info` (message + status→awaiting_applicant + event +
  email); the state-machine additions (legal/illegal transitions to/from awaiting_applicant → 409);
  `ListApplicationEvents`. RLS isolation stays green.
- **Frontend (Vitest+RTL+MSW):** the consolidated detail page renders all sections from a mocked detail
  (applicant, full vessel + insurance + expired badge, labeled field answers, the thread, the history);
  the action bar shows the right actions per status; request-info posts + the thread updates; a non-mooring
  app renders without the map; the applicant `MyApplications` thread + reply + awaiting-applicant highlight.
  The map mechanics stay the jsdom carve-out.
- **Gate:** `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` + clean `make generate`.

## 14. Definition of done

The HM opens any application (any permit type) and sees, in one organized page: the application + custom
answers (labeled), the applicant + a link to their user page, the **full vessel + insurance** (not just the
snapshot), the **submission date**, the **activity history**, and a **two-way message thread**; and can
**act** in every way — start review, **request more info** (→ the applicant is emailed, the app shows
**"awaiting applicant"** in the queue, and the boater replies in-app to bounce it back to under review),
propose (moorings), approve, reject, waitlist, grant, revoke. The mooring map is a panel on the same page;
non-mooring apps use the same page (no inline-grant). The applicant sees + answers the thread. Tests cover
the read assembly, the messages + request-info + status flow, the events read, and the web sections; the
full gate passes; CLAUDE.md documents the consolidated view + the messaging/awaiting-applicant model.
