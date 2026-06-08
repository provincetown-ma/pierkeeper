# User vessels + configurable vessel types — design

**Date:** 2026-06-08
**Status:** Design (approved to write spec)
**Builds on:** the tenant-user model (`users`, RLS), the boater self-service area
(`/applications/mine`, `/permits/mine`, `MyApplications.tsx`), the tenant-scoped-CRUD recipe
(`internal/permits`), the dynamic-field machinery (`ValidateFieldValues`, the `Apply.tsx`
renderer), and the per-tenant seed mechanism (`SeedMooringType` via `platform.Service.Create`).

## 1. Summary

Make **vessels** first-class records that belong to a user (boater or admin alike — an admin is
just a `user` with `role='admin'`). A user can own many vessels. Each vessel has a **type**
(kayak, powerboat, sailboat, …) that drives an **intelligent, expanding form**: pick the type and
the form shows exactly the right fields, with required-vs-optional tuned per type. A **commercial
flag** on the vessel steps the requirements up (insurance, commercial-use, etc.). Insurance is a
**reusable parent record** on the account (a fleet's business policy is entered once and many
vessels reference it). The harbormaster gets three surfaces: a flat **all-vessels table**, the
broadened **users directory** (each user's vessels), and a **vessel-type configurator** (set which
fields appear / required / optional per type, add custom fields and types). Everything is
**municipality-scoped** (tenant RLS + per-tenant seed), so one HM's edits never touch another's.

This is the data foundation for a future slice: streamlined mooring applications (pick-a-vessel +
auto reserved-radius from LOA on the map). That integration is **out of scope here**; the seam is
left ready.

## 2. Locked decisions (with the user)

1. **Vessels belong to users.** Self-service for any logged-in tenant user; an admin manages their
   own vessels the same way (an admin is a user).
2. **Vessel types are first-class, configurable, and municipality-scoped.** Seeded per tenant with
   smart defaults; the HM tunes each type's field schema (appear / required / optional) and may add
   custom fields and custom types. Edits are tenant-isolated (RLS + per-tenant seed).
3. **The "intelligent expand" is driven by type + a `commercial` flag** (a boolean on the vessel,
   orthogonal to type). A charter sailboat or a rental kayak is its normal type with the flag
   checked. Each schema field carries two HM-settable knobs: **Show** (`always` | `when commercial`)
   and **Required** (`optional` | `required` | `required if commercial`).
4. **Insurance is a reusable parent record** (`insurance_policies`) on the user's account, not
   fields re-typed per vessel. A vessel **links** a policy (use-existing-or-add-new picker). A
   commercial kayak under a fleet's business policy links that shared policy and/or carries a **Town
   permit #** field. The "Insurance" requirement knob governs whether a **policy link** is required.
5. **Structured fields only** this slice — no document/photo upload (deferred until object-storage
   infra exists).
6. **Phase the build:** ship **Phase 1** (data model + seeded smart schemas + schema-driven vessel
   form + self-service + HM read surfaces) first, then **Phase 2** (the `/admin/vessel-types`
   configurator). The Phase 1 form is already schema-driven, so it picks up Phase 2 edits for free.
7. **Server is the source of truth** for the conditional validation (`internal/vessels`); the form
   mirrors it for live UX.

## 3. Data model (Phase 1 migrations; all tenant-scoped, `ENABLE` + `FORCE ROW LEVEL SECURITY`,
`tenant_isolation` policy on `app.current_tenant_id`)

- **`vessel_types`** — the per-municipality catalog of types.
  `id, tenant_id, name, slug (UNIQUE(tenant_id,slug)), position int, built_in bool, active bool,
  created_at`. Built-in (seeded) types may be renamed / reordered / deactivated but not deleted;
  custom types (Phase 2) are fully editable/deletable. Slug mirrors permit-type slugs (stable
  reference).
- **`vessel_type_fields`** — the per-type field schema (the editable form definition).
  `id, tenant_id, vessel_type_id (FK ON DELETE CASCADE), field_key text, label text, field_type text
  CHECK in (text, number, date, select, boolean, insurance), show text CHECK in (always, commercial)
  DEFAULT 'always', requirement text CHECK in (optional, required, required_if_commercial) DEFAULT
  'optional', options jsonb NOT NULL DEFAULT '[]', position int, built_in bool,
  UNIQUE(tenant_id, vessel_type_id, field_key)`. `field_key` is a stable key for built-in fields
  (e.g. `beam_ft`, `registration_number`, `commercial_use`, `town_permit_number`, `insurance`) and a
  generated slug for custom fields. The special `field_type='insurance'` row renders as the policy
  picker (its value is the vessel's `insurance_policy_id` column, not `field_values`).
- **`insurance_policies`** — reusable insurance, scoped to a user.
  `id, tenant_id, user_id (FK ON DELETE CASCADE), insured_name text NOT NULL ("named insured" — a
  person or a business), provider text, policy_number text, effective_date date, expiry_date date,
  created_at, updated_at`.
- **`vessels`** — a user's vessel.
  `id, tenant_id, user_id (FK ON DELETE CASCADE), vessel_type_id (FK), name text NOT NULL DEFAULT ''
  (optional), length_ft double precision NOT NULL CHECK (> 0) (always required — the future
  mooring-radius seam), commercial boolean NOT NULL DEFAULT false, insurance_policy_id uuid (nullable
  FK insurance_policies ON DELETE SET NULL), field_values jsonb NOT NULL DEFAULT '{}', created_at,
  updated_at`. **Core columns** = `name`, `length_ft`, `commercial`, `insurance_policy_id` + the type
  FK; **everything else** (beam, draft, registration, town permit, commercial use, hull id,
  year/make/model/color, + HM custom fields) lives in `field_values`, keyed by `field_key`, driven by
  the type's schema. Geometry rule N/A (no geometry on vessels).

### Built-in field catalog (code — `internal/vessels`)

The known built-in `field_key`s + their `field_type` (the menu the seed + configurator draw from):
`propulsion` (select: human/power/sail/sail+power), `beam_ft` (number), `draft_ft` (number),
`registration_number` (text), `hull_id` (text), `town_permit_number` (text), `commercial_use`
(select: fishing/charter/passenger/rental/other), `year` (number), `make` (text), `model` (text),
`color` (text), and the special `insurance` (insurance). `name`, `length_ft`, and `commercial` are
**core** (always present, not in the schema): name optional, length required, commercial a checkbox.

## 4. Seeded smart defaults (per type, per tenant)

The seed populates `vessel_types` (the 7 below) + their default `vessel_type_fields` so a fresh
municipality has a sensible form immediately. Defaults (Show/Required per field; absent = field not
in that type's schema):

| Type | propulsion | beam | draft | registration | hull_id | insurance | commercial_use | town_permit | year/make/model/color |
|---|---|---|---|---|---|---|---|---|---|
| **Kayak / Canoe / SUP** | — | — | — | — | — | always·**req-if-comm** | comm·**req** | comm·opt | color: opt |
| **Dinghy / Tender** | always·opt | always·opt | — | always·opt | always·opt | always·**req-if-comm** | comm·**req** | comm·opt | opt |
| **Powerboat** | always·opt | always·opt | always·opt | always·**req** | always·opt | always·**req-if-comm** | comm·**req** | comm·opt | opt |
| **Sailboat** | always·opt | always·opt | always·opt | always·opt | always·opt | always·**req-if-comm** | comm·**req** | comm·opt | opt |
| **Personal watercraft** | — | — | — | always·**req** | always·opt | always·**req-if-comm** | comm·**req** | comm·opt | opt |
| **Commercial / working vessel** | always·opt | always·opt | always·opt | always·**req** | always·opt | always·**req** | always·**req** | always·opt | opt |
| **Other** | always·opt | always·opt | always·opt | always·opt | always·opt | always·**req-if-comm** | comm·**req** | comm·opt | opt |

(`req-if-comm` = `required_if_commercial`; `comm·` = Show=`commercial`.) Net effect: a pleasure
kayaker sees ~3 inputs (name, length, color, commercial checkbox); checking **commercial** reveals
the *Commercial use* select (required) and flips *Insurance* (the policy picker) to required; a
commercial fishing trawler sees the full set with registration + insurance + commercial-use required.
The "Commercial / working vessel" type is just a convenience preset (insurance/commercial-use already
required without checking the flag — though the flag still applies).

**Seeding mechanism:** `vessels.SeedDefaults(ctx, tenantID)` — idempotent, RLS-scoped via
`store.WithTenantTx`, inserts missing built-in types + their default fields (skips existing by
`(tenant_id, slug)` / `(tenant_id, vessel_type_id, field_key)`). Called from **`platform.Service.Create`
after the tenant tx commits** (exactly like `SeedMooringType`), and added to the dev/prod seed SQL
(`backend/seed/*.sql`) for the existing demo tenants. So every future municipality a super-admin
creates is seeded automatically.

## 5. Validation (`internal/vessels` — server is source of truth)

A pure `ValidateVessel(schema []FieldDef, in VesselInput) error` that mirrors and extends
`applications.ValidateFieldValues`:
- `length_ft` present and `> 0` (always); `name` optional; `commercial` is a bool.
- For each schema field, compute **effective visibility** (`show=always`, or `show=commercial && in.commercial`)
  and **effective required** (`requirement=required`, or `requirement=required_if_commercial && in.commercial`).
  Only effectively-visible fields are considered; effectively-required ones must be present + typed
  (text/number/date/select∈options/boolean), reusing the `ValidateFieldValues` typing rules.
- The special **`insurance`** field: when effectively required, `insurance_policy_id` must be set; the
  service additionally verifies the policy **belongs to the acting user** (RLS-scoped query) → else
  `ErrInvalidInsurance`. A linked policy that's effectively-hidden is ignored (allowed).
- Unknown `field_values` keys (not in the schema) are rejected (→ 400), so the form can't smuggle data.

Sentinels → HTTP: `ErrBadRequest`→400, `ErrInvalidInsurance`→400, `ErrVesselTypeNotFound`→404,
`ErrNotOwner`→403 (self-service ownership).

## 6. Endpoints

### Self-service (`tenancy.RequireTenant` + `auth.RequireAuth`, scoped to `user_id = me`)
- `GET /vessel-types` — the tenant's **active** types + each one's field schema (so the form
  renders). `tenancy.RequireTenant`, auth optional (like `apply/permit-types`); apex → 404.
- `GET /vessels/mine` — my vessels (with resolved `typeName`).
- `POST /vessels` — create (`{ vesselTypeId, name?, lengthFt, commercial, insurancePolicyId?, fieldValues }`).
- `GET /vessels/{id}` — one of mine (`ErrNotOwner`→403).
- `PUT /vessels/{id}` — update mine (full replace of the editable fields).
- `DELETE /vessels/{id}` — delete mine.
- `GET /insurance-policies/mine`, `POST /insurance-policies`, `PUT /insurance-policies/{id}`,
  `DELETE /insurance-policies/{id}` — reusable insurance CRUD, scoped to me. (Create-inline from the
  vessel form posts here, then links the new id.)

### Harbormaster (`auth.RequireAdmin`)
- `GET /admin/users` — **broadened** to all tenant users via a `role` query param
  (`admin` | `user` | `all`, default `all`) + a `vesselCount` per row. The existing "manage admins"
  UI passes `role=admin` to preserve today's behavior; the new directory passes `all`. (Today the
  query hardcodes `role='admin'`; add `ListTenantUsers` with the filter + a `LEFT JOIN` count.)
- `GET /admin/users/{id}/vessels` — that user's vessels (HM view).
- `GET /admin/vessels` — flat table of **every** vessel in the tenant (owner name/email, type, name,
  length, commercial, key fields). RLS-scoped to the tenant.

### Harbormaster configurator (Phase 2, `auth.RequireAdmin`)
- `GET /admin/vessel-types` — full catalog (types + their field schemas + the built-in field menu).
- `POST /admin/vessel-types` — create a custom type (+ its fields).
- `PUT /admin/vessel-types/{id}` — rename/reorder/activate + **replace the field schema** (show /
  required / position / custom fields), atomic in one `WithTenantTx` (the permit-type Create/Update
  "replace the child set" pattern). Built-in types: name/active/fields editable; slug immutable.
- `DELETE /admin/vessel-types/{id}` — custom types only (built-in → 409; deactivate instead). Guard
  against deleting a type that has vessels (→ 409) or `ON DELETE RESTRICT`.

## 7. Web

- **Shared `DynamicField` renderer (DRY, convention #15):** extract the per-field render switch
  (text/number/date/select/boolean) currently hand-rolled in `Apply.tsx` into a shared
  `web/src/lib/fields/` (or `ui/`) component, and have **both** `Apply.tsx` and the new `VesselForm`
  consume it. One place to improve field rendering.
- **Self-service `pages/MyVessels.tsx`** (`/account/vessels`, `RequireTenant`+auth): a list of my
  vessels + a **`VesselForm`** (create/edit) that fetches `GET /vessel-types`, renders the chosen
  type's schema honoring the `show`/`required` knobs + the `commercial` checkbox (re-evaluated live),
  the always-present name/length, and the **insurance policy picker** (`GET /insurance-policies/mine`
  → select existing, or an inline "add a policy" mini-form that POSTs then links). Master-detail per
  convention #15 (`useListDetail` + `RowLink`; single-form Save returns to the list). Linked from the
  map overlay (`Harbor.tsx`) alongside "My permits & applications".
- **HM `pages/AdminVessels.tsx`** (`/admin/vessels`): the flat all-vessels table (owner · type ·
  name · length · commercial · registration/town-permit), linked from the harbor admin overlay.
- **Broaden `pages/AdminUsers.tsx`** to a users directory: an **All / Admins / Boaters** filter
  (`?role=`), a vessel-count column, rows → `AdminUserDetail.tsx` which now also shows the user's
  vessels (read-only cards via `GET /admin/users/{id}/vessels`). Admin create / deactivate /
  reactivate unchanged.
- **Phase 2 `pages/AdminVesselTypes.tsx`** (`/admin/vessel-types`): the configurator — a list of
  types (rename/reorder/activate/add) and, per type, a field editor (toggle each built-in field's
  Show/Required, reorder, add custom fields with type/options) mirroring `AdminPermitTypes`' custom-
  fields editor. One atomic Save per type.

## 8. Future seam (explicitly out of scope here)

`vessels.length_ft` is captured so a future slice can compute a mooring's reserved radius from a
vessel's LOA. A `radiusForLength(lengthFt float64) float64` helper is the single plug-in point; the
mooring-application vessel-picker + auto-radius-on-the-map flow (and any change to
`spatial.ValidateMooringPoint`) is a **separate future feature**, not built here.

## 9. Phasing

- **Phase 1 (build + ship first):** §3 migrations (4 tables) + §4 seed (+ wire into
  `platform.Service.Create` and the dev/prod seeds) + `internal/vessels` (§5 validation, the built-in
  field catalog, the service: CRUD + insurance CRUD, all `WithTenantTx`) + §6 self-service & HM-read
  endpoints + the broadened `GET /admin/users` + §7 web (shared `DynamicField`, `MyVessels`/`VesselForm`,
  insurance picker, `AdminVessels`, broadened `AdminUsers`/detail) + tests. The form renders from the
  **seeded** schema (read-only schema this phase).
- **Phase 2:** §6 configurator endpoints + §7 `AdminVesselTypes` web + tests. Phase 1's schema-driven
  form/validation pick up the edits with no change.

## 10. Testing (convention #17)

- **Backend (`go test ./...`, real PostGIS via `internal/testutil`):** vessel CRUD is RLS-isolated
  (cross-tenant SELECT/UPDATE blocked — extend the isolation gate); `ValidateVessel` per type +
  commercial flag (kayak minimal; commercial flips insurance/commercial-use to required; insurance
  link required → 400 without a policy; policy must belong to the user → 403/400); seed idempotency
  (`SeedDefaults` twice = no dup; covers a freshly-created tenant via `platform.Service.Create`); the
  broadened `GET /admin/users` role filter + vessel counts; non-admin → 403 on HM routes; non-owner →
  403 on self-service. Phase 2: configurator replace-schema + built-in-type delete → 409.
- **Frontend (`pnpm --filter web test`, Vitest+RTL+MSW, `waitFor`):** `MyVessels` renders my vessels +
  the smart form (pick a type → the right fields appear; check commercial → insurance/commercial-use
  appear & required; create posts the right body); the insurance picker (existing + add-inline);
  `AdminVessels` table; `AdminUsers` directory filter + per-user vessels on detail. Phase 2:
  `AdminVesselTypes` edits a field's Show/Required and Saves.
- **Gate:** `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` + clean `make generate`.

## 11. CLAUDE.md + README

Add a **"Vessels (built)"** section (model: the 4 tables + RLS; the seeded municipality-scoped types
+ per-type field schema with the Show/Required knobs + the `commercial` flag; reusable
`insurance_policies`; the self-service + HM-read surfaces; the Phase 2 configurator; the future
mooring-radius seam) and update the **Roadmap**. Note the `DynamicField` shared renderer under
convention #15. Per convention #12, this lands in the same change.

## 12. Out of scope / future

- Mooring-application vessel-picker + auto reserved-radius from LOA (the future slice this enables).
- Document / photo upload (insurance certificate, registration scan) — needs object-storage infra.
- A full business/operator entity grouping vessels across users (reusable `insurance_policies`
  covers the fleet-policy need without it).
- HM **editing** a user's vessels on their behalf (HM is view-only this slice).
- Vessel transfer between users; soft-delete/history.

## 13. Definition of done

Vessels are first-class records owned by users, created/edited through a type-driven smart form that
expands by type + the `commercial` flag, with reusable insurance policies and a Town-permit field —
all server-validated and municipality-scoped (RLS + per-tenant seed wired into super-admin tenant
creation). Boaters and admins manage their own vessels at `/account/vessels`; the HM browses every
vessel (`/admin/vessels`), sees each user's vessels via the broadened users directory. (Phase 2)
The HM tunes each type's field schema and adds custom fields/types at `/admin/vessel-types`, and the
form/validation honor it with no further change. Tests cover RLS isolation, the conditional
validation, seed idempotency, and the web flows; the full gate passes; CLAUDE.md documents it.
