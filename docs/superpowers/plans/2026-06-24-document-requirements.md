# Document Requirements Implementation Plan

> **For agentic workers:** execute slice-by-slice with TDD + frequent commits. Each slice ends green on its gate before the next starts.

**Goal:** Let the HM require file uploads (license, insurance, boat photo, …) as a `document` custom-field type across permit types / vessel types / applicant profile, with a uniform 3-level requirement (optional / required-to-submit / required-to-approve), secure identity-owned storage, and finalize-on-grant retention.

**Architecture:** A new `document` field type in the existing custom-field system; a new identity-owned `documents` table + `documents.Service` over `storage.Store`; uniform `requirement` enum migrated across the three `*_fields` tables; gates reuse the submit validators + the conditional-grant machinery; finalization hooks the grant tx.

**Spec:** `docs/superpowers/specs/2026-06-24-document-requirements-design.md`

**Tech Stack:** Go (chi, pgx, sqlc, golang-migrate), OpenAPI (oapi-codegen / openapi-typescript), Postgres, `internal/storage` (S3 prod / fs dev), React+Vite+TS, Vitest+MSW+RTL.

**Test DB:** pg17 on :5433 — `HARBOR_TEST_DATABASE_URL=postgres://arelenglish@localhost:5433/postgres?sslmode=disable`. Codegen tools in `$(go env GOPATH)/bin`.

---

## Slice 1 — Core (documents storage + field type + requirement unification)

**Files:**
- Migrations: `backend/migrations/0059_documents.{up,down}.sql` (documents table), `0060_field_requirement_unify.{up,down}.sql` (requirement enum + vessel `required_commercial_only` + `config jsonb` on the 3 `*_fields` tables).
- Queries: `backend/queries/documents.sql` (CRUD + finalize + by-owner).
- Service: `backend/internal/documents/service.go` (+ `NewService`).
- Handlers/wiring: `backend/internal/api/document_handlers.go`, `router.go`, `server.go`, `cmd/server/main.go`.
- Fields: `backend/internal/fields/fields.go` (`document` case).
- OpenAPI: `openapi/openapi.yaml` (`Document` schema + `/documents`, `/documents/{id}`; widen field-type + requirement enums).
- Tests: `backend/internal/db/migrate_documents_test.go`, `migrate_requirement_unify_test.go`; `backend/internal/api/documents_e2e_test.go`; `backend/internal/fields/fields_test.go`.

- [ ] **0059** documents (NON-RLS, identity-owned): `id, identity_id, tenant_id NULL, storage_key, original_filename, content_type, size_bytes, expiry_date NULL, finalized_at NULL, created_at`. Index `(identity_id)`. Down: drop. Migration up/down test.
- [ ] **0060** requirement unify: each of `permit_type_fields`/`vessel_type_fields`/`profile_fields` → `requirement text NOT NULL DEFAULT 'optional' CHECK (optional|required_to_submit|required_to_approve)` + `config jsonb NOT NULL DEFAULT '{}'`; `vessel_type_fields` add `required_commercial_only boolean NOT NULL DEFAULT false`. Backfill: permit `required=true`→`required_to_submit`; profile `required`→`required_to_submit`; vessel `required`→`required_to_submit`, `required_if_commercial`→`required_to_submit`+`required_commercial_only=true`. Drop the old `required`/`requirement` columns where replaced. Widen field-type CHECKs to include `document`. Down reverses (collapse back). Migration up/down test (backfill correctness, esp. vessel commercial).
- [ ] sqlc `documents.sql`: `InsertDocument`, `GetDocument`, `DeleteDocument` (owner+not-finalized guarded), `FinalizeDocuments` (by ids), `ListDocumentsByOwner`. `sqlc generate`.
- [ ] `internal/fields`: add `case "document"` (required ⇒ value is a non-empty doc-id or array; reject unknown). Unit test.
- [ ] OpenAPI: `Document` schema; `POST /documents` (multipart→Document), `GET /documents/{id}` (binary), `DELETE /documents/{id}`. `make generate`.
- [ ] `documents.Service`: `Upload(ctx, identity, tenant*, file) (Document, error)` (size + baseline content-type allowlist; stream to Store; insert row), `Get/AuthorizedGet`, `Delete(owner-guard + 409 finalized)`, `Finalize(ids)`. Wire into `NewServer` + `cmd/server/main.go` (reuse the `storage.Store` already built for ingest).
- [ ] Handlers: `POST /documents` (hand-mounted multipart, `RequireAuth`), `GET /documents/{id}` (binary stream + Content-Disposition; authorize owner-or-HM-usage-link), `DELETE /documents/{id}`.
- [ ] e2e: upload→download (owner 200; stranger 403; admin-with-usage-link later) ; delete (owner 204; finalized→409); size/type reject. **Gate:** `go test ./... -timeout 600s`.

## Slice 2 — Permit applications wiring

- [ ] `AdminPermitTypes` (web) builder: "Document" field-type option + doc-config (acceptedTypes/expires/multiple/instructions) + 3-level requirement selector (replace the required checkbox). Permit service reads/writes `config` + `requirement`.
- [ ] Apply submit gate: `Submit` validates `document` fields at the `required_to_submit` level (server) + `DynamicField` document case (web) in `Apply`/`ApplyPanel`.
- [ ] Grant approve gate: `transition` grant arm blocks on missing/expired `required_to_approve` docs unless `conditional`; finalize referenced application docs at grant.
- [ ] `ApplicationWorkspace`: render document fields as download links + expiry badge; grant action lists missing/expired + "Grant conditionally".
- [ ] Tests: permit-type builder (web), apply-with-doc e2e (submit gate, approve gate, conditional override, finalize), workspace render. **Gate.**

## Slice 3 — Applicant profile

- [ ] `profile` service + `AdminProfileFields` + `MyProfile` + `ProfileCapture`: document fields; `ProfileComplete`/`missingRequiredProfile` use the submit subset; conditional auto-clear covers docs.
- [ ] `DynamicField` document case already built (Slice 2) — reuse. Global doc reuse (identity values).
- [ ] Finalize profile docs at grant (Slice-1 finalize extended to profile keys). Tests. **Gate.**

## Slice 4 — Vessels

- [ ] `vessels` types_admin + `AdminVesselTypes` + `MyVessels`: document fields + `required_commercial_only`; `effectiveRequired` honors the modifier. HM usage-link read shows vessel docs in `AdminUserDetail`.
- [ ] Finalize vessel docs at grant (load the vessel row in the grant tx). Tests. **Gate.**

## Slice 5 — Doc-option polish

- [ ] Accepted-types enforced where a doc is attached to a field (per-field, all contexts); expiry warnings in HM review; multiple-file UX; instructions display. Cross-cutting test sweep + CLAUDE.md. **Final gate + deploy.**

---

**Conventions:** #1 OpenAPI-first, #2 sqlc, #3/#16 documents private+access-controlled+identity-owned, #11 audit admin mutations where relevant, #12 keep CLAUDE.md current each slice, #15 reuse fields/DynamicField/storage, #17 tests each slice.
