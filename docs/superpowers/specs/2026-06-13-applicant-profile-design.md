# HM-configurable applicant profile + progressive capture + conditional approval — design

**Date:** 2026-06-13
**Status:** Design (approved to write spec)
**Builds on:** the configurable field-schema patterns (`vessel_types`/`vessel_type_fields` + the
`AdminVesselTypes` configurator + the neutral `internal/fields` validator + `DynamicField` renderer),
the per-tenant seed pattern (`vessels.SeedDefaults`/`permits.SeedMooringType` wired post-commit in
`platform.Service.Create`), the apply flow (`Apply.tsx`/`ApplyPanel.tsx` + `applications.Submit`), the
grant/permit lifecycle (`permits` table + `grantPermit`/`transition`), and the consolidated HM review page
+ `awaiting_applicant`/request-info machinery (just shipped).

## 1. Summary

Make applying easy: capture only what's **required** up front, let people fill the rest in later, and let
the **HM decide which applicant fields they need and which are required**. Three parts:

1. **HM-configurable applicant profile** — a per-tenant **profile-field schema** the HM manages (which
   fields, required vs optional, order), seeded with **Full name (required), Mailing address (required),
   Phone (optional), Seasonal address (optional)**. Addresses are a new **structured `address` field type**
   (street / street2 / city / state / ZIP). Values are stored **per user** and validated by the shared
   `internal/fields` package.
2. **Progressive capture** — apply enforces only the tenant's **required** profile fields; optional ones
   are deferred. A new **`/account/profile`** ("My profile") page lets users complete/edit anytime;
   logged-in applicants reuse their stored profile and are prompted only for missing required fields.
3. **Conditional approval** — on the consolidated review page the HM can **grant conditionally** (the
   granted permit is flagged *conditional* while required info is still missing) **or fill the missing
   fields in themselves** and grant fully. A conditional permit **auto-clears** to fully-approved the
   moment the holder's required profile is complete (boater or HM completes it).

## 2. Data model (migration 0038)

- **`profile_fields`** (per-tenant configurable schema; tenant-scoped, RLS `ENABLE`+`FORCE`,
  `tenant_isolation`): `id, tenant_id, field_key text, label text, field_type text CHECK (field_type IN
  ('text','number','date','select','boolean','address')), requirement text NOT NULL DEFAULT 'optional'
  CHECK (requirement IN ('optional','required')), options jsonb NOT NULL DEFAULT '[]', position int NOT
  NULL DEFAULT 0, built_in bool NOT NULL DEFAULT false, created_at`. `UNIQUE(tenant_id, field_key)`.
  Mirrors `vessel_type_fields` minus the per-type FK + the `show` knob (profile fields are always shown;
  only `requirement` ∈ {optional, required} — no `required_if_commercial`).
- **`users.profile_values jsonb NOT NULL DEFAULT '{}'`** — the user's answers keyed by `field_key`
  (mirrors `vessels.field_values`). Address values are nested objects (§3).
- **`permits.conditional boolean NOT NULL DEFAULT false`** — the granted permit is flagged when it was
  granted with the holder's required profile still incomplete. **A boolean flag, NOT a new `status`**, so
  the permit stays `status='active'` throughout — it still counts for capacity (`CountActivePermitsForType`/
  `SpotHasActivePermit` are untouched) and is fully usable; the flag is just a "pending info" marker that
  auto-clears (§5). (Status stays `active|expired|revoked`; no CHECK change.)
- **Built-in field catalog** — the four seeded fields are `built_in`: `full_name` (text, required),
  `mailing_address` (address, required), `phone` (text, optional), `seasonal_address` (address, optional).
  A catalog (Go) defines their key/label/type so the configurator can re-add a removed built-in and so the
  server derives a built-in field's label/type (server is the source of truth — mirrors the vessel-type
  built-in integrity).

## 3. The `address` field type (`internal/fields`)

- `internal/fields` (the neutral leaf validator) gains `'address'`. An address **value** is a JSON object
  decoding to `map[string]any` `{street, street2?, city, state, zip}` (all strings). **The generic
  required gate does NOT cover this** — `isEmpty` returns false for any non-string value, so an empty
  address object `{}` would pass the existing required check. Therefore the **`case "address"` does its OWN
  required-parts check**: type-assert `v.(map[string]any)` (non-object → error); required ⇒ `street`,
  `city`, `state`, `zip` all present + non-empty (street2 optional); optional ⇒ absent/empty allowed, but a
  present value must be a well-formed object. `MarshalFieldValues` already `json.Marshal`s nested objects
  (no change). **Consumer asymmetry (no break):** `vessels.ValidateVessel` rejects unknown keys and only
  ever builds `FieldDef`s from its own five offered types, so it never constructs an `address` `FieldDef` —
  the new validator case is inert for vessels; `applications`/`profile` (which don't reject unknown keys)
  use it.
- This makes `address` available to any `internal/fields` caller; only the **profile** schema offers it in
  v1 (the permit/vessel builders keep their five types — no CHECK change to `permit_type_fields`/
  `vessel_type_fields`). The shared web `DynamicField` gains an `address` case (a small street/city/state/
  ZIP sub-form; value = the nested object).

## 4. The configurable schema — HM configurator + seed

- **Service (`internal/profile`, a new small package — or fold into an existing one):** `ProfileField`
  DTO (`{key,label,type,requirement,options,builtIn,position}`); `GetSchema(tid)` (the tenant's fields +
  the built-in catalog menu); `SaveSchema(tid, fields)` — atomic **replace** of the whole set in one
  `WithTenantTx` (delete + re-insert positioned by index), mirroring the vessel-type configurator. Server
  integrity: a built-in field's `key/label/type` are derived from the catalog (client overrides dropped);
  a built-in field can't be deleted (re-added if missing) — but its `requirement` IS editable (the HM can
  make `phone` required); custom fields are fully editable; `select` needs ≥1 option; duplicate keys → 400.
- **Endpoints (`auth.RequireAdmin`):** `GET /admin/profile-fields` → `{fields, builtInFields}`;
  `PUT /admin/profile-fields {fields}` → 200 the saved schema (atomic replace; validation → 400).
- **Seed:** `profile.SeedDefaults(tid)` — idempotent (no-op if any `profile_fields` exist), inserts the
  four built-ins. Wired post-commit in `platform.Service.Create` (next to `SeedDefaults`/`SeedMooringType`)
  + the dev/prod seed SQL (`backend/seed/*.sql`). Existing tenants are backfilled by an idempotent
  per-tenant `DO`-block in migration 0038 (mirrors 0033/0034 backfills) so Provincetown/Gloucester get the
  defaults.

## 5. Profile values — storage, reads/writes, auto-clear

- **Reads/writes:**
  - `GET /me/profile` (`RequireAuth`) → `{fields: [ProfileField], values: {key→value}}` — the tenant
    schema + the caller's stored `profile_values` (so the profile page renders the form).
  - `PUT /me/profile {values}` (`RequireAuth`) → validates the **required** fields via
    `fields.ValidateFieldValues`, stores to `users.profile_values`, **syncs** `full_name`→`display_name`,
    then runs **conditional auto-clear** (below). 400 on missing required / bad address.
  - `PUT /admin/users/{id}/profile {values}` (`RequireAdmin`, RLS-scoped) — the HM fills in/edits a user's
    profile (the review page's "fill it in yourself" path); same validation + auto-clear. (The admin
    `GET /admin/users/{id}` detail already exists; the consolidated review page also embeds the applicant's
    profile + completeness — see §7.)
- **Required-completeness** is a pure helper `profileComplete(schema, values) bool` (all `required` fields
  present + non-empty; addresses → their required parts). Used at apply-enforcement, at grant (to decide
  conditional), and at auto-clear.
- **Auto-clear (§1 decision):** after any profile save (me or admin) for a user, if `profileComplete` is
  now true, flip that user's `permits` rows with `conditional=true` → `false` (in the same tenant tx) +
  best-effort notify the HM ("a conditional permit was completed"). No new charge (the permit was already
  granted/active). Idempotent.
- **`conditional` is a point-in-time grant artifact, frozen at grant; auto-clear only flips `true→false`,
  NEVER `false→true`** (documented limitation, §10). So a later schema change (the HM marks a new field
  required) does **not** retroactively re-flag already-granted permits. Consequence: a holder's *live*
  `profileComplete` can read false while their permit's `conditional=false` — that's intended. The
  **review-page completeness indicator (§7) is advisory** (computed live from the current schema) and is
  **decoupled from the `conditional` flag**; the boater "complete your profile" prompt (§7) keys on holding
  a `conditional=true` permit (not on live completeness), so it won't nag holders about fields made
  required after their grant. **Ownership of the auto-clear write:** the `permits` table is written today
  only by `internal/applications` (`grantPermit`); to avoid a layering smudge, `profile.SaveProfile` calls
  a small shared method (e.g. `applications.ClearConditionalIfComplete(tid, userID)` / a `permits`-domain
  query run in the same tx) rather than `internal/profile` `UPDATE`-ing `permits` directly.

## 6. Progressive capture at apply (generalizes the intake gate)

- `ApplyRequest` gains **`profile: {key→value}`** (the applicant's profile answers for this submission).
  `Submit`:
  - resolves the applicant (authed user or seamless email→unclaimed account, as today);
  - **merges** `in.Profile` into the user's `profile_values` (new account ⇒ store them; logged-in ⇒ fill
    in any provided values — **never blank out existing values**: merge key-by-key, only overwriting a key
    when the incoming value is non-empty);
  - on the **seamless anonymous-create** path, set the new account's `display_name` from
    `profile["full_name"]` (NOT the legacy `in.ApplicantName`, which the new form may not send) and store
    `profile_values` in the SAME Submit tx — so the grant `holder` name (read from `users.display_name`)
    isn't regressed to empty;
  - **enforces the tenant's REQUIRED profile fields** against the merged values (`profileComplete` over the
    required subset, **tenant-wide — runs for every permit type**, positioned before the mooring block) →
    400 listing the missing fields. This **subsumes the existing anonymous-name gate** (the
    `in.ApplicantName == ""` check, a SEPARATE gate) because `full_name` is required by default.
  - **Mooring intake gate:** drop ONLY the `in.Phone == ""` clause from the `spatialMode==mooring` block
    (phone is now an *optional* profile field); **KEEP the vessel clauses** (`VesselName`/`VesselType`/
    `VesselLoaFt` stay required for mooring). Email stays required for identity.
  - Optional fields are simply deferred (not required to apply).
- **Web apply** (`Apply.tsx` + `ApplyPanel.tsx`): fetch the **public** profile schema (the new
  `GET /profile-fields`, §9 — `tenancy.RequireTenant`, auth optional, so an **anonymous** applicant can
  read it; the admin/`/me` reads aren't reachable anonymously); render the **required** profile fields
  inline via `DynamicField` (incl. the address sub-form). For a logged-in user, prefill from their profile
  (via `GET /me/profile`) and show only the still-missing required fields ("we just need a couple more
  things"); anonymous users fill the required fields + email. Submit sends `profile`. Optional fields show
  a subtle "you can finish your profile later" pointer to `/account/profile`.

## 7. Conditional approval (the review page)

- The consolidated review page (`ApplicationWorkspace.tsx`) **Applicant section** shows the applicant's
  profile + a **completeness indicator** ("Profile incomplete — missing: Mailing address"), with an
  **Edit** affordance that PUTs `/admin/users/{id}/profile` (the HM fills it in). **Resolved (not "or"):**
  `AdminApplicationDetail.applicant` gains **`profileValues`** (the applicant's stored answers — otherwise
  not reachable by an admin) **+ `profileComplete`** (server-computed bool); the page fetches the **schema**
  via `GET /admin/profile-fields` (already loaded for the configurator) to render labels/types/required.
  (Adding `profileValues`/`profileComplete` to the existing `ApplicantSummary` in `detail.go` is a clean
  additive change.)
- The **action bar** grant gains a conditional path: when the HM approves→grants and the required profile
  is **incomplete**, they choose **"Grant conditionally"** (grants with `permits.conditional=true`) or
  **complete the info first** then **Grant**. When the profile IS complete, plain Grant (conditional=false).
  **Server re-check (inside the grant tx):** the grant reads the holder's `profile_values` + the tenant
  schema and runs `profileComplete`; if **incomplete AND the grant body's `conditional` is not explicitly
  true**, it returns the sentinel **`ErrProfileIncomplete` → 409** (a structured error the action bar
  branches on to prompt the conditional choice) — so a non-conditional grant can't silently approve an
  incomplete profile, and `conditional` can't be set false when actually incomplete. `grantPermit` sets the
  flag; everything else (mooring/spot assignment, the permit_fee charge, period) is unchanged. (Completeness
  is checked in `transition`/`Assign`, which gain the schema+values read.)
- **Granted-permit reads** (`/permits/mine`, `/admin/permits`, the review page's granted list) surface the
  `conditional` flag (a "Conditional — pending your info" badge). The boater's `MyApplications`/permits view
  shows a **"Complete your profile to finalize your permit"** prompt linking to `/account/profile` when they
  hold a conditional permit; completing it auto-clears (§5) and the badge clears.

## 8. Web surfaces

- **Admin configurator** `pages/AdminProfileFields.tsx` (`/admin/profile-fields`, "Applicant info") —
  mirrors `AdminVesselTypes`: list the fields, add built-in (from the catalog menu) / add custom, set each
  field's **Required** toggle, reorder, one atomic Save. Built-in guards (key/label/type read-only,
  no-delete but requirement editable). Linked from the Harbor admin overlay.
- **Boater profile** `pages/MyProfile.tsx` (`/account/profile`, "My profile") — renders the schema via
  `DynamicField` (+ address), loads/saves `/me/profile`, shows required vs optional, flash on save. Linked
  from the Harbor boater overlay (next to "My vessels"/"My insurance"). Completing it clears any conditional
  permit.
- **`DynamicField`** gains the `address` sub-form (street / street2 / city / state / ZIP), value = the
  nested object; reused by the profile page, the apply form, and the HM edit.

## 9. Contract (OpenAPI, additive except the apply/grant bodies)

- `ProfileField` (`{key,label,type,requirement,options,builtIn,position}`) + `ProfileFieldInput`;
  `ProfileSchema` (`{fields, builtInFields}` for the configurator); `MyProfile` (`{fields, values}`).
- `Address` (`{street,street2?,city,state,zip}`) — referenced by address values (values are free-form
  jsonb in the contract — keyed map — but document the address shape).
- `ApplyRequest.profile` (object, optional). Grant/`AssignRequest.conditional` (bool, optional).
  `Permit.conditional` (bool). `AdminApplicationDetail` gains `applicant.profileValues` +
  `applicant.profileComplete` (or the page fetches the schema separately).
- Endpoints: `GET/PUT /admin/profile-fields` (HM configurator, `RequireAdmin`); **`GET /profile-fields`**
  (PUBLIC schema read — `tenancy.RequireTenant`, auth optional → 404 at the apex; returns just the
  tenant's profile field defs so the **anonymous apply form** can render the required fields);
  `GET/PUT /me/profile` (`RequireAuth` — schema + the caller's values); `PUT /admin/users/{id}/profile`
  (`RequireAdmin`, RLS-scoped). `AdminApplicationDetail.applicant` gains `profileValues` + `profileComplete`
  (additive). `ApplyRequest.profile`, `AssignRequest.conditional`, `Permit.conditional` additive.
  Regenerate both ends.

## 10. Out of scope / future

- Address autocomplete / USPS validation / geocoding (v1 is plain structured text fields).
- Per-permit-type profile requirements (v1 is one tenant-wide profile schema; a permit type needing extra
  fields uses its existing custom `fields`).
- `required_if_*` conditional requirement on profile fields (v1 = optional|required only).
- Document/file profile fields; profile change history/audit; bulk HM edits.
- A formal "conditional" permit *status* (we use a flag; capacity semantics unchanged).
- **Retroactive re-flagging:** `conditional` is frozen at grant + only auto-clears `true→false` (§5) — a
  schema change that makes a new field required does NOT re-flag already-granted permits; the review-page
  completeness indicator is advisory and decoupled from the flag.

## 11. Testing (convention #17)

- **Backend (Go, real PostGIS):** migration 0038 (the table + RLS + `users.profile_values` +
  `permits.conditional` + the backfill seed + down-reversibility); the `fields` package `address` type
  (required parts, optional empty, bad shape); the configurator `SaveSchema` (atomic replace, built-in
  integrity — requirement editable, key/label/type derived, no-delete-builtin, dup key 400, RLS);
  `SeedDefaults` (idempotent, the four built-ins); `GET/PUT /me/profile` (validation, display_name sync);
  `PUT /admin/users/{id}/profile` (admin-only, RLS); **apply enforcement** (required profile missing →
  400; optional deferred; profile merged onto the user; the old mooring phone gate replaced); **conditional
  grant** (`conditional=true` when incomplete; server refuses a false-grant when incomplete; the flag on
  the permit; capacity still counts it); **auto-clear** (completing the profile flips the holder's
  conditional permits). The cross-tenant isolation gate stays green.
- **Frontend (Vitest+RTL+MSW):** the configurator (add/require/reorder/save, built-in guards); the profile
  page (renders the schema incl. the address sub-form, required validation, save); the apply form (prompts
  only missing required fields, sends `profile`); the review page (completeness indicator + HM edit +
  grant-conditionally); the boater "complete your profile" prompt for a conditional permit; the
  `DynamicField` address render. Map = jsdom carve-out.
- **Gate:** `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` + clean `make generate`.

## 12. Definition of done

The HM configures which applicant fields they need + which are required on an "Applicant info" page (seeded
with Full name/Mailing address required, Phone/Seasonal address optional; addresses structured). Applying
captures only the required fields (the rest deferred); a boater completes/edits their info anytime on a
"My profile" page. When reviewing, the HM sees the applicant's profile + completeness, can **fill in
missing fields themselves**, and can **grant conditionally** when info is still owed — and a conditional
permit **auto-clears** to fully approved the instant the required info is complete. Existing tenants are
backfilled with the default schema. Tests cover the schema config + seed, the address type, the profile
read/write + display-name sync, apply-time required enforcement (replacing the hardcoded gate), conditional
grant + the flag (capacity unaffected), and auto-clear; the full gate passes; CLAUDE.md documents the
applicant-profile model, the `address` field type, progressive capture, and the conditional-permit flag.
