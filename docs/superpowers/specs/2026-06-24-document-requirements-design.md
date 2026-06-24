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
is the 3-level enum**. A document field's config carries (stored on the existing `*_fields`
schema rows, mostly in their `options jsonb`): `acceptedTypes` (e.g. `["pdf","jpg","png"]`),
`expires` (bool — collect an expiry date), `multiple` (bool), and `instructions` (text; reuse the
existing label/help affordance).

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
  for raster ingest. **Per-file size cap** (constant, e.g. 25 MB) + a **baseline content-type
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
  `required`/`required_if_commercial` ⇒ `required_to_submit` (the commercial-only gating stays on
  the existing `show=commercial` axis; effective-required already accounts for it).
The shared **`internal/fields`** validator gains a `document` case (required ⇒ ≥1 non-expired
referenced doc present) and a notion of "effective required at submit" vs "at approve."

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
At **grant**, in the grant tx, collect the document-ids referenced by the granted application —
its own `field_values` (permit document fields) **plus** the profile/vessel documents it relied on
— and set `finalized_at = now` on those `documents` rows. Deletion is refused once finalized.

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
