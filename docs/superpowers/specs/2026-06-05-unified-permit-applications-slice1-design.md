# Unified Permit Applications — Slice 1: apply → grant lifecycle

**Date:** 2026-06-05
**Status:** Design (approved to write spec)
**Program:** "Applying for a permit" — decomposed into Slice 1 (this doc), Slice 2 (waitlist),
Slice 3 (payments). This spec covers **Slice 1 only**.

## 1. Summary

Today the platform has two disconnected halves:

- A mature, **mooring-specific** application system (`internal/applications`,
  `mooring_applications`) — state machine, three mooring "kinds", spatial validation,
  intake fields, an event log, counter-proposals, and "assign creates a mooring."
- A new **permit-type builder** (`internal/permits`, `permit_types` + `permit_type_fields`
  + `permit_spots` + `area_geom`) that defines *what* a municipality issues/charges for,
  but has **no apply flow**.

Slice 1 unifies them into **one application → grant lifecycle that works for any permit
type**, with moorings folded in as a built-in spatial permit type. A boater can apply for
any active permit type, see their pending applications, and see their granted permits; the
harbormaster (HM) gets one review queue across all permit types and grants permits from it.

**Explicitly out of scope** (later slices): waitlists and waitlist position (Slice 2);
payments and the waitlist-maintenance fee (Slice 3, offline-first); online card payment
(the separate Stripe Connect program).

## 2. Goals / non-goals

**Goals**
- One data model + service + lifecycle for permit applications, regardless of type.
- Moorings become the built-in **Mooring** permit type; existing mooring data is migrated,
  not duplicated. Moorings keep working exactly as before (proven by the existing test suite
  staying green).
- Boater can: apply for a permit type (answer its custom fields + make its spatial choice),
  view pending applications, view granted permits.
- HM can: see one review queue across all types, review, and grant/deny.
- Unified vocabulary: terminal success status is **`granted`**; an issued instance is a
  **permit** (`permits` table).

**Non-goals (Slice 1)**
- No waitlist, no payments, no renewals/expiry automation (a `period_end` is stored but
  nothing acts on it yet).
- No new spatial *drawing* UX for non-mooring types beyond picking an existing spot.
- No change to the permit-type **builder** UI except hiding `mooring` as a creatable mode.

## 3. Key decisions (locked with the user)

1. **Moorings = a seeded built-in permit type.** Each tenant gets a `Mooring` permit type
   (`spatial_mode = 'mooring'`); existing moorings/claim-boxes/applications backfill to it.
2. **Offline payments later.** Slice 1 has no payment; Slice 3 adds offline "record payment"
   first, online Stripe later.
3. **Evolve in place.** Generalize the existing `mooring_applications`/`internal/applications`
   rather than building a parallel system.
4. **Vocabulary unified:** `assigned → granted`; issued instances are `permits`.
5. **Boater entry:** a dedicated `/apply` page lists active permit types; moorings *also*
   keep the map "Get a mooring" CTA. Both feed the same application model.

## 4. Data model

### 4.1 `permit_types` (existing — extend the enum)

Add `'mooring'` to the `spatial_mode` CHECK: `none | area | spots | mooring`. The builder UI
does **not** offer `mooring` (reserved); it exists only on the seeded Mooring type.

### 4.2 `mooring_applications` → `permit_applications` (rename + extend)

Rename the table (and its indexes/policy follow it). New/changed columns:

| column | type | notes |
|---|---|---|
| `permit_type_id` | `uuid NOT NULL REFERENCES permit_types(id)` | the type applied for. **Added nullable, backfilled (§4.4 step 4), then set `NOT NULL`** — existing rows have no value at `ADD COLUMN` time |
| `field_values` | `jsonb NOT NULL DEFAULT '{}'` | answers keyed by `permit_type_fields.id` |
| `permit_spot_id` | `uuid REFERENCES permit_spots(id) ON DELETE SET NULL` | chosen spot (spots mode) |
| `kind` | `text` (now **nullable**) | mooring sub-action; only set when `spatial_mode='mooring'` |
| `status` | CHECK updated | `assigned` value migrated → `granted` |

Kept as-is: `requested_point`, `claim_box_id`, `mooring_id`, `applicant_phone`,
`vessel_*`, `note`, `proposed_point`, `proposed_permit_number`, `created_at`, `updated_at`,
RLS. The `kind` CHECK is relaxed to allow NULL (mooring values unchanged otherwise).

`mooring_application_events` → renamed `permit_application_events` (FK + column
`application_id` unchanged in meaning). Event `to_status`/`from_status` values get
`assigned→granted` migrated.

### 4.3 `permits` (new — granted instances)

Tenant-scoped, RLS forced:

```
permits (
  id              uuid pk,
  tenant_id       uuid not null references tenants(id) on delete cascade,
  permit_type_id  uuid not null references permit_types(id),
  application_id  uuid references permit_applications(id) on delete set null,
  holder_user_id  uuid not null references users(id) on delete cascade,
  permit_number   text not null default '',
  status          text not null default 'active'
                    check (status in ('active','expired','revoked')),
  period_start    date,
  period_end      date,            -- derived from billing_period at grant; nothing acts on it yet
  field_values    jsonb not null default '{}',   -- snapshot at grant
  mooring_id      uuid references moorings(id) on delete set null,   -- mooring type
  permit_spot_id  uuid references permit_spots(id) on delete set null, -- spots type
  created_at      timestamptz not null default now()
)
indexes: (tenant_id), (holder_user_id), (permit_type_id)
```

A spot is "taken" iff an `active` permit references it (enforced in-tx at grant).

### 4.4 Migration & backfill (single migration, ordered)

1. Extend `permit_types.spatial_mode` enum to include `mooring`.
2. **Seed a Mooring permit type per existing tenant** (name "Mooring permit",
   `spatial_mode='mooring'`, `billing_period='seasonal'`, `price_cents=0`, a sane
   `gl_code`, `active=true`). New tenants get one created by the platform tenant-create
   path (service change, not migration).
3. Rename `mooring_applications` → `permit_applications`; add the new columns; relax `kind`;
   update the `status` CHECK to use `granted` instead of `assigned`.
4. Backfill: `permit_type_id` = that tenant's Mooring type for every existing application;
   `UPDATE ... SET status='granted' WHERE status='assigned'`.
5. Rename `mooring_application_events` → `permit_application_events`; migrate its status
   values `assigned→granted`.
6. Create `permits`; **backfill one `permits` row per already-granted mooring** so existing
   granted moorings show up under "My permits". `permits.holder_user_id` is `NOT NULL` while
   `moorings.owner_user_id` is **nullable**, so backfill **only moorings with
   `status='assigned'` AND `owner_user_id IS NOT NULL`** (an owned, granted mooring); skip
   available/unowned moorings (they are not granted permits). Set `mooring_id`,
   `permit_number` from the mooring, `period_*` null/derived. Where an application exists,
   link `application_id`.
7. Down migration reverses (rename back, drop columns/tables, `granted→assigned`).

`sqlc.yaml` schema list updated. This is the highest-risk step; see §8.

## 5. Lifecycle / state machine

Statuses (Slice 1): `submitted → under_review → approved → granted`, plus `proposed`
(counter-proposal — spatial/mooring only), `rejected`, `withdrawn`. This is the existing
machine with `assigned` renamed to `granted`; transition table unchanged in shape.

`granted` is terminal-success and triggers permit creation (see §6.2). `waitlisted` is **not**
added in Slice 1 (Slice 2).

## 6. Backend (`internal/applications`, generalized)

### 6.1 Submit
`Submit` input gains `PermitTypeID`, `FieldValues map[string]any`, and a spatial selection.
Validation (server is source of truth), all inside one `WithTenantTx`:
- The permit type exists, is `active`, belongs to the tenant.
- **Required custom fields** present in `field_values` (per `permit_type_fields.required`);
  `select` values must be one of the configured options; basic type sanity (number/date).
- **`field_values` is keyed by `permit_type_fields.id`.** Views resolve labels at render
  time from the *current* field definitions; values whose field was later deleted are still
  shown by stored key (a small "unlabeled field" fallback). Acceptable for Slice 1.
- **Spatial choice legal for the mode:**
  - `none` → no spatial fields.
  - `area` → no selection (informational only).
  - `spots` → `permit_spot_id` is a spot of this type and not already taken.
  - `mooring` → existing behavior: `kind` ∈ {point, claim_existing, claim_box} with the
    current `ValidateMooringPoint` / claim-box / claim-existing logic.
- Atomic submit + conditional mooring reservation (existing) + initial event.

### 6.2 Grant (rename of Assign)
`Grant` (admin) transitions `approved|proposed → granted`, and in one tx:
- Creates a `permits` row (holder = applicant, snapshot `field_values`, `permit_number`,
  `period_start = today`, `period_end` from `billing_period`).
- **mooring** type → create/assign the mooring (existing `CreateAssignedMooring` /
  `AssignExistingMooring`, vessel/permit snapshot, auto-label) and link `mooring_id`.
- **spots** type → mark the chosen spot taken (guarded: no other `active` permit for it →
  else 409) and link `permit_spot_id`.
- **none/area** → permit only.
- Writes the `granted` event.

### 6.3 Reads / endpoints (OpenAPI-first, regenerated)
- Public/auth-optional `POST /applications` — now requires `permitTypeId`, accepts
  `fieldValues`, spatial selection. (Back-compat for the mooring map flow preserved by the
  client sending the Mooring type id + `kind`.)
- `GET /applications/mine` (pending; generalized DTO: permit type name, field values, status).
- `POST /applications/{id}/{withdraw|accept|decline}` (unchanged semantics).
- **New** `GET /permits/mine` — the holder's granted permits.
- `GET /admin/applications` (queue, all types) + `GET /admin/applications/{id}` (detail incl.
  field values) + `POST /admin/applications/{id}/{start-review|approve|reject|grant|propose}`
  (`assign`→`grant` rename).
- **New** `GET /admin/permits` — granted permits for the tenant (lightweight list).
- `GET /apply/permit-types` (or reuse a public read) — active permit types for the boater
  apply page (name, description, price, period, fields, spots availability, spatial mode).

### 6.4 Emails
Existing branded mail on submit/approve/reject/grant stays; copy now names the permit type
(not hardcoded "mooring").

## 7. Web UX

### 7.1 Boater
- **`/apply`** (new, tenant, auth-optional like the map apply): a list of active permit types
  (name, price/period, description). **Apply** opens a form: render the type's custom fields
  (text/number/date/select/boolean) + the spatial step by mode (`none`: none; `spots`: choose
  an available spot from a list; `area`: contextual note; `mooring`: link to the map
  "Get a mooring" flow). Submit → confirmation (+ claim-account email for anonymous, as today).
- **`/applications`** generalized to show pending applications for any type (type name +
  status + submitted info). 
- **My permits**: **decided — one combined page** at `/applications` with two sections,
  "Pending applications" and "My permits" (granted). No sibling route.

### 7.2 HM
- **`/admin/applications`** queue generalized: each row shows permit type + applicant +
  status; opens the workspace. Mooring-type apps keep the **map** workspace
  (`ApplicationWorkspace`); non-mooring apps get a simpler grant panel (review field values →
  permit number + grant). 
- **Granted permits** list (lightweight) per tenant for the HM.

### 7.3 Map
"Get a mooring" stays as the mooring type's spatial apply UX; it now submits with the Mooring
`permitTypeId` + `kind`. No other map change in Slice 1.

## 8. Risks & mitigations

- **Migration risk (highest).** Renaming the table + status values + backfilling references
  while keeping moorings working. Mitigation: the **cross-tenant isolation test** and the
  **entire existing mooring/application e2e suite must stay green** after the change — they are
  the acceptance gate. Run them against the external PG17 test DB. The down migration is
  authored and exercised.
- **Vocabulary churn (`assigned→granted`).** Mechanical but wide (state machine, queries,
  handlers, web labels, tests). Done as a discrete, search-driven step.
- **Field-value validation.** Server validates required/select; keep it strict and unit-tested
  (bad type/missing required/unknown spot → 400/409).
- **Spot double-grant.** Concurrency guarded in-tx (one `active` permit per spot), mirroring
  the existing `claim_existing` race guard; covered by a test.
- **Back-compat of `POST /applications`.** The existing map flow must keep working; covered by
  the existing application e2e (updated to pass the Mooring type id).

## 9. Testing

- Keep green: `internal/db` isolation test, `internal/applications` + `internal/api`
  application/map/mooring e2e (updated for the rename + `permitTypeId`).
- New: submit-for-a-generic-type (fields + spot) → grant → `permits` row + spot taken;
  required-field / bad-select / taken-spot validation → 400/409; `GET /permits/mine` and
  `GET /admin/permits`; mooring still grants + creates the mooring under the new vocabulary.
- Migration: applied forward on a DB seeded with legacy moorings/applications → data intact,
  Mooring type present, statuses migrated, one permit per previously-assigned mooring.

## 10. Files (indicative)

- `backend/migrations/0025_unified_permit_applications.{up,down}.sql`; `sqlc.yaml`.
- `backend/queries/{permit_applications,permits}.sql` (renamed/extended + new).
- `backend/internal/applications/*` (generalized service, state machine rename, grant logic,
  permits reads); `internal/permits` (seed-on-tenant-create hook; enum).
- `openapi/openapi.yaml` (+ regen Go/TS); `internal/api/*` handlers + router.
- `web/src/pages/Apply.tsx` (new), `MyApplications.tsx`/permits, `AdminApplications.tsx`,
  `ApplicationWorkspace.tsx`; nav links; `App.tsx` route.
- `CLAUDE.md` (Applications section rewritten for the unified model; **also update the
  "Permit types — built" section's caveat** "moorings remain their own specialized flow …
  convergence is future work" so the doc doesn't contradict itself — convention #12).

## 11. Definition of done

Boater applies for a non-mooring permit type (fields + optional spot) and a mooring (map),
sees both as pending, the HM grants both from one queue, and both appear under the boater's
granted permits — while every pre-existing mooring test stays green and legacy mooring data
is intact post-migration. CLAUDE.md updated in the same change.
