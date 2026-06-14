# Applicant profile + progressive capture + conditional approval — implementation plan

> REQUIRED SUB-SKILL: superpowers:subagent-driven-development. TDD; checkbox steps. Subagents commit on the branch and STOP (the controller reviews + merges + pushes).

**Goal:** A per-tenant HM-configurable applicant **profile** (seeded full_name/mailing_address required, phone/seasonal_address optional; addresses structured), **progressive capture** (apply requires only required fields, rest deferred to `/account/profile`), and **conditional approval** (HM grants a permit flagged `conditional` when info is missing, or fills it in; auto-clears when the required profile is complete).

**Spec:** `docs/superpowers/specs/2026-06-13-applicant-profile-design.md` (read it — the spec-review clarifications are baked in).

**Setup:** `export HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable"`; `export PATH="$(go env GOPATH)/bin:$PATH"`; `make generate` from repo ROOT. Latest migration = 0037 → new = **0038**.

**Key anchors (verified by the spec-review):**
- `internal/fields/fields.go` — `FieldDef`/`ValidateFieldValues`/`isEmpty`. **`isEmpty` returns false for non-string values**, so the new `case "address"` MUST do its own required-parts check (type-assert `map[string]any`; required → street/city/state/zip non-empty). `MarshalFieldValues` already handles nested objects. Leaf pkg imported by applications + vessels (vessels rejects unknown keys + never builds an address FieldDef → inert there).
- Configurator precedent: `internal/vessels/types_admin.go` (atomic replace, built-in integrity via catalog, requirement editable) + `web/src/pages/AdminVesselTypes.tsx` + `web/src/ui/DynamicField.tsx`. `vessel_type_fields` table (migration 0032) is the schema-table model.
- Seed precedent: `vessels.SeedDefaults` (idempotent, `WithTenantTx`) wired post-commit in `platform/service.go:181-188`; dev/prod seed SQL `backend/seed/*.sql`; backfill `DO`-block precedent migration 0033.
- Apply gate: `applications/service.go` Submit — the anonymous-name gate (`in.ApplicantName==""`, ~line 136) and the mooring intake gate (`spatialMode==mooring`: `Phone==""||VesselName==""||...`, ~lines 248-253). Seamless create (~lines 160-167) sets `DisplayName: ptrOrNil(in.ApplicantName)`. Grant `holder` reads `app.ApplicantName` (= users.display_name). `transition`/`grantPermit` (`applications/permits.go`) create the permit (`Status:"active"` hardcoded).
- Permits: `permits` table status `active|expired|revoked`; capacity queries (`granted_permits.sql` `CountActivePermitsForType`/`SpotHasActivePermit`) count `status='active'` — a `conditional boolean` leaves them untouched (a conditional permit still counts).
- `AdminApplicationDetail`/`ApplicantSummary` in `applications/detail.go` (gains profileValues+profileComplete). The review page `web/src/pages/ApplicationWorkspace.tsx` (Applicant section + action bar). Boater `web/src/pages/MyApplications.tsx`.

---

# Phase 1 — Backend: schema + address type + seed + contract

**Gate:** `go test ./...` + `make generate` clean.

### Task 1.1: migration 0038 + the `address` field type
- `internal/fields/fields.go`: add `case "address"` to `ValidateFieldValues` (own required-parts check; type-assert `map[string]any`; non-object → error). Unit-test it (required parts, optional empty, bad shape, street2 optional). Add `'address'` nowhere else (no CHECK changes to permit/vessel field tables).
- `backend/migrations/0038_applicant_profile.up.sql`:
  - `profile_fields` (id, tenant_id, field_key text, label text, field_type text CHECK in (text,number,date,select,boolean,address), requirement text NOT NULL DEFAULT 'optional' CHECK in (optional,required), options jsonb NOT NULL DEFAULT '[]', position int NOT NULL DEFAULT 0, built_in bool NOT NULL DEFAULT false, created_at; UNIQUE(tenant_id,field_key)); RLS ENABLE+FORCE + tenant_isolation policy.
  - `ALTER TABLE users ADD COLUMN profile_values jsonb NOT NULL DEFAULT '{}'`.
  - `ALTER TABLE permits ADD COLUMN conditional boolean NOT NULL DEFAULT false`.
  - **Backfill `DO`-block** (per-tenant, idempotent — skip a tenant that already has profile_fields): insert the four built-ins (full_name text required, mailing_address address required, phone text optional, seasonal_address address optional) for every existing tenant. Mirror 0033's DO-block.
  - `.down.sql`: `DELETE FROM profile_fields`; `ALTER TABLE permits DROP COLUMN conditional`; `ALTER TABLE users DROP COLUMN profile_values`; `DROP TABLE profile_fields`. (Reversible.)
  - Add `0038_applicant_profile.up.sql` to `sqlc.yaml` schema list.
- Test `backend/internal/db/migrate_profile_test.go`: table+RLS forced; users.profile_values + permits.conditional exist; the backfill seeded 4 built-ins for a seeded tenant; down-reversibility.
- Commit.

### Task 1.2: `internal/profile` package (schema CRUD + seed + reads + completeness) + contract
- New `internal/profile` (imports `internal/fields` + `db.Store`): `ProfileField` DTO (`{Key,Label,Type,Requirement,Options,BuiltIn,Position}`); a built-in catalog (the 4 fields' key/label/type). Methods (all `WithTenantTx`):
  - `GetSchema(tid)` → the tenant's fields (ordered) + the built-in catalog menu.
  - `SaveSchema(tid, fields)` — atomic replace (delete all + re-insert positioned); built-in integrity (derive key/label/type from catalog, requirement editable; no-delete-builtin → re-add missing built-ins; select needs ≥1 option; dup key → ErrBadRequest); → the saved schema.
  - `SeedDefaults(tid)` — idempotent (no-op if any profile_fields), insert the 4 built-ins. Wire into `platform/service.go` Create post-commit (next to vessels.SeedDefaults) + `backend/seed/seed.sql` + `prod_ptown.sql`.
  - `GetProfile(tid, userID)` → the user's `profile_values`; `SaveProfile(tid, userID, values, isAdmin)` — validate required via `fields.ValidateFieldValues` over the schema, merge-not-blank, store to `users.profile_values`, sync `full_name`→`users.display_name`, then call the conditional auto-clear (Phase 2 — for Phase 1 leave a TODO or the call no-ops until permits.conditional logic lands; simplest: implement the clear query now: `UPDATE permits SET conditional=false WHERE holder_user_id=$1 AND conditional AND <profileComplete>` — but profileComplete is Go-side, so do: if `profileComplete(schema,values)` then run a `ClearConditionalForHolder(userID)` query). 
  - `profileComplete(schema, values) bool` — pure helper (required fields present+non-empty; addresses → required parts). Exported for applications (grant + apply).
- Queries `backend/queries/profile.sql`: ListProfileFields, ReplaceProfileFields (or delete+insert), GetUserProfileValues, UpdateUserProfileValues (+ display_name), ClearConditionalForHolder.
- OpenAPI: `ProfileField`/`ProfileFieldInput`, `ProfileSchema` ({fields,builtInFields}), `MyProfile` ({fields,values}), `Address` ({street,street2?,city,state,zip}). Endpoints `GET/PUT /admin/profile-fields` (RequireAdmin), `GET /profile-fields` (public, tenancy.RequireTenant), `GET/PUT /me/profile` (RequireAuth), `PUT /admin/users/{id}/profile` (RequireAdmin). Handlers + router. `make generate`.
- Tests (api e2e): admin saves a schema (built-in requirement editable, dup key 400, non-admin 403); public `GET /profile-fields` (200 on tenant host, 404 apex); `GET/PUT /me/profile` (required validation, display_name sync); `PUT /admin/users/{id}/profile` (admin, RLS); seed (4 built-ins on a fresh tenant). Commit.

---

# Phase 2 — Backend: progressive capture + conditional grant + auto-clear

**Gate:** `go test ./...` + `make generate` clean.

### Task 2.1: apply-time required enforcement + profile merge + seamless name sync
- `applications/service.go` Submit: add `Profile map[string]any` to `SubmitInput`; map `ApplyRequest.profile` → it in the handler.
  - Resolve applicant; **merge** `in.Profile` into the user's `profile_values` (new account: store; logged-in: overwrite a key only when the incoming value is non-empty — never blank existing). On the seamless-create path set `DisplayName` from `profile["full_name"]` (not `ApplicantName`) and store profile_values in the same tx.
  - **Required enforcement (tenant-wide, before the mooring block):** load the profile schema, run `profile.ProfileComplete(schema, mergedValues)` over the required subset → `ErrBadRequest` (list missing) if incomplete. This subsumes the anonymous-name gate (`in.ApplicantName==""` — can be removed or left harmless since full_name covers it; remove if clean).
  - **Mooring gate:** remove ONLY the `in.Phone == ""` clause; keep the vessel clauses.
- Test: required profile missing → 400; optional deferred; profile merged onto the user (incl. anonymous → display_name set from full_name); mooring vessel intake still enforced; logged-in apply doesn't blank existing profile. Commit.

### Task 2.2: conditional grant + the flag + ErrProfileIncomplete + auto-clear wiring
- `permits.conditional`: `grantPermit`/`CreatePermit` gains a `conditional bool` param (default false). The grant query sets it.
- `transition`/`Assign` (the grant path): add a `conditional` option to `AssignOpts` + `AssignRequest.conditional`. Inside the grant tx: read the holder's profile_values + schema, `ProfileComplete`. If incomplete AND not `conditional` → `ErrProfileIncomplete` (new sentinel → 409). If incomplete AND conditional → grant with `conditional=true`. If complete → `conditional=false` (ignore a stray true). Everything else (mooring/spot assign, permit_fee charge, period) unchanged.
- Auto-clear: `SaveProfile` (Phase 1) already calls `ClearConditionalForHolder` when complete — confirm it flips the holder's `conditional=true` permits to false (true→false only). Best-effort HM notify (optional/skip if heavy).
- `Permit` reads (`/permits/mine`, `/admin/permits`, the granted lists): surface `conditional`. `AdminApplicationDetail.applicant` gains `profileValues` + `profileComplete` (computed via the schema). 
- OpenAPI: `AssignRequest.conditional`, `Permit.conditional`, the detail fields. `make generate`.
- Test (api e2e): grant with incomplete profile + no conditional → 409; with conditional → permit `conditional=true` (still counts for capacity — assert `CountActivePermits`); complete profile → conditional false; the holder completing their profile (`PUT /me/profile`) flips their conditional permit to false; the permit_fee charge raised on conditional grant. Commit.

---

# Phase 3 — Web: configurator + profile page + address render

**Gate:** `pnpm --filter web test` + build.

### Task 3.1: `DynamicField` address + `AdminProfileFields` configurator
- `web/src/ui/DynamicField.tsx`: add an `address` case — a sub-form (street / street2 / city / state / ZIP) bound to a nested object value; mirror the other cases' value/onChange shape.
- `web/src/pages/AdminProfileFields.tsx` (`/admin/profile-fields`, "Applicant info") — mirror `AdminVesselTypes`: list the fields, add built-in (catalog menu) / add custom, a **Required** toggle per field, reorder ↑/↓, atomic Save (`PUT /admin/profile-fields`). Built-in guards (key/label/type read-only, no delete, requirement editable). Route in `App.tsx` (RequireAdmin); link from the Harbor admin overlay; webui routeTable entry. Test (MSW): add/require/reorder/save; built-in guards.

### Task 3.2: `MyProfile` page
- `web/src/pages/MyProfile.tsx` (`/account/profile`, "My profile") — `GET /me/profile` → render the schema via `DynamicField` (incl. address), required markers, `PUT /me/profile` on save, flash. Route (RequireAuth) + Harbor boater-overlay link + webui routeTable. Test (MSW): renders schema incl. address sub-form, required validation, save. Commit.

---

# Phase 4 — Web: apply capture + review conditional + boater prompt

**Gate:** `pnpm --filter web test` + build.

### Task 4.1: apply form collects required profile fields
- `web/src/pages/Apply.tsx` + `web/src/map/ApplyPanel.tsx`: fetch the public `GET /profile-fields`; render the **required** profile fields inline via `DynamicField`; logged-in → prefill from `GET /me/profile`, show only missing required; anonymous → required + email. Send `profile` in the apply body. A "finish your profile later" pointer to `/account/profile`. Replace the old hardcoded phone field with the profile-driven fields. Test: prompts only missing required; sends `profile`.

### Task 4.2: review page conditional + boater prompt
- `ApplicationWorkspace.tsx`: the Applicant section shows the profile (values resolved via the schema from `GET /admin/profile-fields`) + a **completeness indicator** + an **Edit** affordance (`PUT /admin/users/{id}/profile`); the action bar's grant offers **Grant conditionally** when incomplete (handle the 409 `ErrProfileIncomplete` → prompt the choice) and plain Grant when complete; a "Conditional" badge on a conditional permit.
- `MyApplications.tsx` (+ the permits view): a **"Complete your profile to finalize your permit"** prompt → `/account/profile` when the boater holds a `conditional` permit; the Conditional badge. Test: completeness indicator + grant-conditionally; boater prompt for a conditional permit. Commit.

---

# Phase 5 — Docs + final review + ship
- CLAUDE.md: the applicant-profile model (configurable schema + the `address` field type + `users.profile_values`), progressive capture (the generalized apply gate), conditional permits (the flag + auto-clear), migration 0038, the new endpoints/pages. README if needed.
- Full gate; final whole-branch review; merge → deploy → verify.

## DoD
Per spec §12.
