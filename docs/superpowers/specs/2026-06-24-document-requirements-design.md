# Document requirements — design (umbrella + Slice 1)

**Date:** 2026-06-24
**Status:** approved (inline brainstorm), ready for the Slice 1 implementation plan

## Goal

Let the harbormaster require **file uploads** (driver's license, insurance, photo of boat, …
whatever they decide) as part of **permit setup, vessel-type setup, and the applicant profile**,
and let them set, per item, whether it is **optional**, **required to submit a form**, or
**required to approve a permit**. Maximize HM UI simplicity (one field builder, one requirement
selector) while giving them all the knobs they'll realistically need.

## Decisions (from brainstorming)

1. A document requirement is a **new `document` field type** in the EXISTING custom-field system —
   not a separate subsystem. Reuses the field builder, `DynamicField`, `internal/fields`
   validation, and `field_values` storage everywhere they already exist (permit types, vessel
   types, applicant profile).
2. One **3-level requirement** enum on EVERY custom field (all types, not just documents):
   **`optional` / `required_to_submit` / `required_to_approve`**. Replaces today's inconsistent
   `required` boolean/enums.
3. Approval gate for `required_to_approve`: **hard block by default + an explicit "Grant
   conditionally" override** → a `conditional` permit (reuses the existing conditional-permit
   machinery that auto-clears when the holder completes the item).
4. Verification: **presence is enough** (no per-document accept/reject workflow yet — future).
5. Profile/vessel documents are **global** (uploaded once, reused at every municipality; HM sees
   them via a usage-link, like vessels/insurance). Permit-type documents are **per-application**
   (tenant-scoped).
6. Document-field options the HM gets: **accepted file types**, **expiry date**, **instructions/
   help text**, **allow multiple files**.
7. Ownership/retention: the boater **owns and can remove** an uploaded document **until it becomes
   part of an approved record**. Once an application referencing it is **granted**, the document is
   **finalized (locked)** and cannot be deleted.

## A. Core model

### `document` field type
A document requirement is a custom field with `field_type = "document"`. In the field builder,
selecting "Document" reveals the document options; for all field types, the **requirement selector
is the 3-level enum**. A document field's config carries: `acceptedTypes` (e.g. `["pdf","jpg","png"]`), `expires` (bool —
collect an expiry date), `multiple` (bool), and `instructions` (text). **Storage shape (resolved
from spec review):** the existing `options jsonb` column is a plain `[]string` (select choices) and
its `DecodeOptions`/`encodeOptions` paths assume that, so doc options do **NOT** reuse `options`.
Add a new nullable **`config jsonb`** column to each of the three `*_fields` tables for the
document options (and any future per-type field config); `options` stays `[]string` for `select`.
`instructions` reuses the existing label/help affordance.

### `field_values` holds references, not bytes
A document field's **value** in the existing `field_values` jsonb is a **document-id reference**
(a single id, or an array when `multiple`). No file bytes in the DB or in `field_values`.

### `documents` table (NEW) — identity-owned, mirrors the global vessels model
Non-RLS, identity-owned (like `vessels`/`insurance_policies` since migration 0053), with app-layer
authorization. Columns: `id`, `identity_id` (owner), `tenant_id` (nullable — set for
permit-application documents; NULL for global profile/vessel documents), `storage_key` (opaque),
`original_filename`, `content_type`, `size_bytes`, `expiry_date` (nullable, boater-entered),
`finalized_at` (nullable — set at grant; locks deletion), `created_at`. Indexed by `identity_id`.

## B. Storage, upload, download, delete, security

- **Bytes** live in the existing **`storage.Store`** (filesystem dev / S3 prod), under opaque keys
  (e.g. `documents/{identity}/{uuid}`), streamed up via the `MultipartReader` pattern already used
  for raster ingest (`sonar_handlers.go`). **Wiring (resolved from spec review):** the API `Server`
  does NOT hold a bare `storage.Store` today — the Store is only reachable via `ingest.Service`.
  Add a new **`documents.Service`** (owns the `documents` table + the `storage.Store`) wired into
  `NewServer` (mirrors how `ingest`/`profile` were added). **Per-file size cap** (constant, e.g. 25 MB) + a **baseline content-type
  allowlist** (pdf + common images) enforced at upload; per-field `acceptedTypes` enforced where
  the doc is attached to a field (form save/submit).
- **`POST /documents`** (`RequireAuth`, multipart `file`): streams to storage, validates size +
  baseline type, inserts a `documents` row, returns `{ id, originalFilename, contentType,
  sizeBytes }`. The client then puts `id` into the field value and saves/submits the form.
- **`GET /documents/{id}`** (`RequireAuth`): authorizes the requester — the **owner** (by
  identity), OR an **HM with access** (global doc → any tenant where the owner has a usage-link;
  tenant doc → that tenant's admins) — then streams the file from storage with `Content-Type` +
  `Content-Disposition`. **Never a public URL.**
- **`DELETE /documents/{id}`** (`RequireAuth`, owner only): **409** if `finalized_at` is set
  ("part of an approved permit's record"); otherwise delete the storage object + the row. A
  dangling reference in any pending form resolves to "missing" (re-uploadable).
- **Security:** private + access-controlled throughout; at-rest encryption delegated to the S3
  bucket (prod) + filesystem perms (dev) — no app-layer file encryption (key management is its own
  project; this is the accepted "encrypt where reversibility is required" path of convention #16).
  Virus scanning is out of scope (future).

## C. The 3-level requirement (unification)

Migrate `permit_type_fields`, `vessel_type_fields`, `profile_fields` to a single
`requirement text CHECK (requirement IN ('optional','required_to_submit','required_to_approve'))`:
- `permit_type_fields.required boolean` → `required_to_submit` when true, else `optional`.
- `profile_fields.requirement (optional|required)` → `required` ⇒ `required_to_submit`.
- `vessel_type_fields.requirement (optional|required|required_if_commercial)` →
  `required` ⇒ `required_to_submit`, `optional` ⇒ `optional`.

**Vessel commercial-conditionality (resolved from spec review — the blanket "collapse to
`show=commercial`" rule was LOSSY).** A vessel field can be `show=always` + `required_if_commercial`
= *always visible, required only when the vessel is commercial* — which `show=commercial` (hidden
for non-commercial) cannot express. So vessels **retain a commercial-only modifier on the
requirement**: add `vessel_type_fields.required_commercial_only boolean DEFAULT false`; migrate
`required_if_commercial` ⇒ `requirement=required_to_submit` + `required_commercial_only=true`.
`vessels/validate.go`'s `effectiveRequired(field, commercial)` becomes: required (per the level) AND
(`!required_commercial_only` OR `commercial`). Permit/profile fields have no commercial axis. (This
keeps the HM's requirement selector the 3 levels everywhere, with a vessel-only "only if commercial"
checkbox alongside it — unchanged in spirit from today.)

**`hm_assigned` is preserved, untouched.** `permit_type_fields.hm_assigned` (the submit-gate
exclusion in `applications/fields.go`) is **orthogonal** to the requirement enum and is NOT folded
in. An hm_assigned field is excluded from the applicant submit gate as today; a `required_to_approve`
non-hm-assigned document is the new path for "the HM needs this before granting."

**Blast radius (every site that reads the requirement, must change in lockstep — contract-first):**
3 migration CHECKs; `internal/fields` (`FieldDef.Required` stays a bool; callers compute it per
gate); permits (`service.go` DTO/reads/`writeFields`); profile (`service.go` `ProfileComplete` +
`validFieldType`; `applications/profile.go`; the apply submit gate + the conditional gate);
vessels (`validate.go` `effectiveRequired`, `catalog.go` seeds, `types_admin.go`); 3 OpenAPI enums
(`PermitField`/`ProfileField(Input)`/`VesselTypeField`); web mirrors (`DynamicField.tsx`,
`AdminProfileFields.tsx`/`MyProfile.tsx`/`lib/profile.ts`, `AdminVesselTypes.tsx`/`MyVessels.tsx`).
**Every literal `== "required"` check** (`profile/service.go`, `applications/profile.go`,
`lib/profile.ts`, `MyProfile.tsx`) is rewritten to the new enum.

The shared **`internal/fields`** validator gains a `document` case (required ⇒ ≥1 non-expired
referenced doc present) and the requirement is resolved into `FieldDef.Required` **per gate**: the
**submit** validators consider `required_to_submit`; the **approve** gate considers
`required_to_approve` (and, for vessels, the commercial modifier).

### Gates
- **`required_to_submit`**: blocks form submit/save (client + server) — same path as today's
  required fields (incl. the tenant-wide profile gate on application submit).
- **`required_to_approve`**: submittable without it; **grant is hard-blocked** unless every
  required-to-approve item (including non-expired required documents) is satisfied, OR the HM
  uses the explicit **"Grant conditionally"** override (`AssignRequest.conditional`, already wired)
  → a `conditional` permit that auto-clears when provided.
- **Expiry**: an expired required document counts as **not satisfied** for both gates + shows the
  HM an "expired" badge.

### Finalization (retention rule)
At **grant**, in the existing grant tx (the `transition` grant arm — the single hook point), collect
the document-ids referenced by the granted application and set `finalized_at = now` on those
`documents` rows; deletion is refused once finalized. **Collecting the ids is schema-aware (resolved
from spec review):** doc references live in jsonb, so the tx must load the relevant **field schemas
to find which keys are `document` fields**, then extract the id/array values from each source:
- the application's own `field_values` (permit-type document fields) — already loaded in the tx;
- the holder's `identities.profile_values` (profile document fields) — already loaded (`loadProfileValues`);
- the **vessel's `field_values`** (vessel-type document fields) — **NOT loaded today**; add a
  `GetVessel(app.vessel_id)` read in the grant tx (vessels is global/non-RLS, safe inside the tx).

Stamping `finalized_at` on the non-RLS `documents` table from inside `WithTenantTx` is safe (the RLS
GUC only filters RLS tables). **Global-doc lock is cross-tenant by design:** a profile/vessel
document is global, so granting at one municipality finalizes it everywhere it's referenced — the
boater-facing "this document is locked (part of an approved permit)" state is therefore global, not
per-tenant. State this in the boater UI copy.

## D. UI (reuses existing surfaces)

- **HM builders** (`AdminPermitTypes`, `AdminVesselTypes`, `AdminProfileFields`): "Document" added
  to the field-type dropdown → reveals the doc options; the 3-level requirement selector replaces
  the old required checkbox on all field types.
- **Boater** — `DynamicField` gains a **`document` case**: an upload control (pick → `POST
  /documents` → show filename + remove ✕ + download link; an expiry-date input when `expires`;
  multiple uploads when `multiple`). Used in `Apply`, `MyProfile`, `MyVessels`. The remove ✕ is
  hidden/disabled once the document is finalized.
- **HM review** (`ApplicationWorkspace` + `AdminUserDetail` vessel/profile cards): each document
  renders as a **download link** + an expiry/expired badge; the grant action lists what's
  missing/expired and offers **"Grant conditionally."**

## E. Build order (slices)

This is large; it ships in slices, each its own plan→build with tests. **This spec is the umbrella;
Slice 1 is planned first.**

- **Slice 1 — core (planned next).** `documents` table (migration) + `storage` wiring + `POST/GET/
  DELETE /documents` + the `document` field type in `internal/fields` + the **3-level requirement
  unification** migration across the three `*_fields` tables + the contract types. No context wired
  yet beyond what's needed to test upload/download/delete + validation. Gate: Go e2e
  (upload→download auth matrix→delete/finalize-lock; migration up/down) + the fields validator unit
  tests.
- **Slice 2 — permit applications.** Wire the `document` field into apply (submit gate),
  grant (approve gate + conditional override + finalization), and the `ApplicationWorkspace`
  review; the builder's Document type in `AdminPermitTypes`.
- **Slice 3 — applicant profile.** Document fields on `profile_fields` + `AdminProfileFields` +
  `MyProfile` + the profile completeness/conditional-clear path; global doc reuse.
- **Slice 4 — vessels.** Document fields on `vessel_type_fields` + `AdminVesselTypes` +
  `MyVessels` + the HM usage-link read.
- **Slice 5 — doc-option polish.** Accepted-types enforcement UI, expiry warnings, multiple-file
  UX, instructions; any cross-cutting cleanup.

## Out of scope (future)

Per-document HM accept/reject verification workflow; virus scanning; app-layer file encryption /
KMS; document versioning/history; non-image/PDF types beyond the allowlist.

## Conventions touched

#1 (OpenAPI-first for the new endpoints + types), #2 (sqlc), #3/#16 (documents are sensitive →
private, access-controlled, identity-owned; mirrors the global vessels model), #15 (reuse the
fields system / `DynamicField` / `storage.Store`), #17 (tests each slice).
