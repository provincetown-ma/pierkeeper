# Permit show page — design

**Date:** 2026-06-23
**Status:** approved (inline brainstorm), ready for implementation plan

## Goal

One canonical, authenticated, **read-only** show page for a single permit record, reachable
from anywhere a permit (or permit number) appears in the UI. It shows only data we already
have today. Lineage/renewal-history and two-way correspondence are explicitly **out of scope**
(deferred to later work).

## The record (application ↔ permit reconciliation)

Conceptually one continuous thing: an application **becomes** a granted permit on approval,
and once granted it is **immutable**. In the current schema these are still **two linked rows**
— granting a `permit_applications` row creates a separate `permits` row (`permits.application_id`
FK). **We do NOT merge the tables** (large migration, out of scope). Instead the show page is a
single lifecycle view that resolves from either side and renders the right phase:

- **Pre-grant (application phase):** the `permit_applications` row exists, no `permits` row yet.
  Show the application's current state: status, submitted info, vessel snapshot, requested/
  proposed location, applicant, any charges (e.g. waitlist fee). Nothing immutable yet.
- **Granted (permit phase):** the `permits` row exists. Show the immutable granted permit —
  number, term, status, approver, location (with a read-only map), vessel, holder, custom field
  values, and money — reading the originating application for the submitted data.

"The record" is therefore addressable as a **permit (by number)** or as an **application
(by id)**; the page renders whichever phase the data is in. The page is read-only throughout
(granted = immutable). Action surfaces (HM `ApplicationWorkspace`, boater `MyApplications`)
are unchanged — this is a focused read view, not a replacement for them.

## Routing & key

- New route **`/permits/:key`** → `web/src/pages/PermitShow.tsx`.
- `:key` resolution (server-side), in order:
  1. **Permit number** (the pretty URL for a granted, numbered permit).
  2. **UUID** — a permit id, **or** an application id (pre-grant, or a granted permit whose
     number is still pending/blank).
- **Pending permits** (granted but blank `permit_number`) and **pre-grant applications** route
  by UUID; numbered granted permits get the pretty `/permits/{number}` URL.

### Uniqueness migration

`permits.permit_number` is `text NOT NULL DEFAULT ''` with **no uniqueness constraint** today.
To resolve a number to exactly one permit:

- Add a **partial unique index**: `CREATE UNIQUE INDEX ... ON permits (tenant_id, permit_number)
  WHERE permit_number <> ''`. (Blank/pending permits are exempt; many may coexist.)
- The migration includes a **pre-check** that no tenant currently has duplicate non-blank
  numbers (only Provincetown is live; expected clean). If duplicates exist the migration fails
  loudly rather than silently picking a winner.
- Enforce at write time: **assign-number** and **grant** map a unique-violation to **409**
  (`pgerr.IsUniqueViolation`), surfaced to the HM as "that permit number is already in use."
- Down migration drops the index.

## Backend — one read endpoint

**`GET /permits/view/{key}`** — `tenancy.RequireTenant` + `auth.RequireAuth`.

- Resolve `key` (number-first, then UUID as permit-id, then UUID as application-id), all within
  the tenant (RLS). Assemble in one `WithTenantTx`.
- **Authorization:** tenant admin (`IsAdminHere`) → any record in the tenant; otherwise the
  caller must be the holder/applicant. Anyone else (or unknown key) → **404** (don't leak
  existence).
- Returns a new **`PermitView`** DTO (superset of today's `PermitDetail`):
  - **Phase/identity:** `phase` (`application` | `granted`), permit type name, permit number
    (or empty when pending), `status`, `conditional`, term (`periodStart`/`periodEnd`).
  - **Money:** the record's `charges` (kind, description, amountCents, status, method, paidAt)
    + `balanceCents` (Σ owed). Embedded server-side (an admin viewing a boater's record can't
    use `/charges/mine`). Charges are matched by `permit_id` (granted) or `application_id`
    (pre-grant).
  - **Location:** `{kind: mooring | spot | none, label, point}` from `mooring_id` /
    `permit_spot_id` (granted) or the application's requested/proposed point (pre-grant). `point`
    is GeoJSON (house rule: `ST_AsGeoJSON`).
  - **Vessel:** the snapshot we already store (name/type/LOA) + linked vessel fields if present.
  - **Holder/applicant:** display name; **email gated to holder/admin**.
  - **Approved by:** display name of the `admin` actor on the grant event (the
    `permit_application_events` row with `to_status='granted'`, `actor_kind='admin'`, via
    `application_id`). Nullable / best-effort — dropped silently if absent.
  - **Custom fields:** `fieldValues` rendered with labels (incl. HM-assigned) resolved via the
    permit type's field map.
- The existing `GET /permits/{id}` (holder `PermitDetail`) stays for now; the new page uses
  `view/{key}`.

Contract-first (convention #1): add `PermitView` + the new path to `openapi/openapi.yaml`, then
`make generate` (Go `gen.go` + TS `schema.ts`). New sqlc queries in `queries/granted_permits.sql`
(resolve-by-number, the approver lookup) and a charges-by-permit/by-application read.

## Frontend — `PermitShow.tsx`

- `usePageTitle("Permit {number || …}")` (convention #13, first hook). Inline not-found body;
  load errors via `useFlash` (convention #14).
- Layout: header (number or "Pending #" + type + `PermitStatusBadge` + Conditional badge), then
  cards — **Term**, **Location** (label + a **read-only locator map** on granted permits, reusing
  existing map components, e.g. a non-interactive `LocationPicker`/`MapView` read), **Vessel**,
  **Holder** (+ approver), **Custom fields**, **Cost** (balance + charge rows reusing
  `ChargeStatusBadge` + the `money` helper).
- Reuse existing primitives: `PageShell`, `Card`, `PermitStatusBadge`/`ChargeStatusBadge`
  (extract from `MyApplications` if needed — convention #15), `money`/date helpers.
- Replace the boater-only `MyPermit.tsx` with this page (DRY — one permit page). Keep
  `/account/permits/:id` as a **redirect** to `/permits/:id` so existing email CTAs keep working.

## Reachability (modest link repointing)

Point existing permit references at the canonical URL (`/permits/{number || id}`):
- HM `AdminPermits` rows; boater `MyApplications` "My permits" rows.
- The map mooring popup's permit number (`mooringPopupHTML`).
- The application workspace's granted-permit link.
- The "View your permit" email CTA (`permitLink`) → the canonical URL.

## Tests (convention #17)

- **Backend e2e** (`internal/api/...`): resolve-by-number; resolve-by-uuid (permit + application);
  holder sees own / admin sees any / non-owner-non-admin → 404; pending permit via UUID; charges +
  approver + location surfaced; assign-number/grant duplicate number → 409.
- **Migration up/down** test for the partial unique index (incl. the duplicate pre-check).
- **Frontend** `PermitShow.test.tsx` (Vitest + MSW + RTL): renders number/status/term/vessel/
  location/charges/holder/approver; not-found state; admin-vs-holder email gating; redirect from
  `/account/permits/:id`.

## Docs

- Update **CLAUDE.md** (convention #12): the new endpoint, `PermitView`, the route, the
  uniqueness invariant, and the application↔permit read reconciliation.
- Add `/permits/:key` → "Permit" to the `internal/webui` `routeTable` for link previews
  (convention #13).

## Out of scope (deferred)

Renewal lineage / permit history across terms; two-way permit-scoped correspondence; public
(unauthenticated) viewing; merging `permit_applications` and `permits` into one table.
