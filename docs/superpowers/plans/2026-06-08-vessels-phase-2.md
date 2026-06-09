# Vessels — Phase 2 Implementation Plan (vessel-type configurator)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the harbormaster configure vessel types — edit each type's field schema (which fields appear / required / optional, reorder, add custom fields), the type-level insurance settings, rename/activate types, and add/delete custom types.

**Architecture:** Mirror the permit-type builder (`internal/permits` + `AdminPermitTypes.tsx`) over the **existing** Phase-1a `vessel_types`/`vessel_type_fields` tables (NO migration). New sqlc Update/Delete/replace queries; `vessels.Service` gains `CreateType`/`UpdateType`/`DeleteType` (atomic "replace the field set" pattern) + an admin `ListAllTypes` + the built-in field catalog menu; OpenAPI + `RequireAdmin` endpoints; a React `AdminVesselTypes` builder. Server enforces built-in integrity (built-in field label/type derived from the catalog; built-in types can't be deleted / slug-renamed) and a delete-in-use guard.

**Tech Stack:** Go (chi, pgx, sqlc), OpenAPI (oapi-codegen / openapi-typescript), React + Vite + TS + Tailwind + `@harbor/core`, Vitest+RTL+MSW.

**Spec:** `docs/superpowers/specs/2026-06-08-vessels-design.md` (Phase 2, §6/§7/§9).

---

## Context for the implementer

- **Conventions (CLAUDE.md):** OpenAPI spec first → `make generate` regenerates both ends (#1); sqlc is the DB boundary (#2); tenant from context only (#4); app queries in `WithTenantTx` (#5); server is the source of truth for validation + built-in integrity (#6); DRY — consume generated `@harbor/core` types, no `as never` (#15); all code ships with tests (#17); CLAUDE.md current in the same change (#12).
- **The build gate (after each task):** `cd backend && go test ./... -timeout 360s` + `pnpm --filter web test` + `pnpm --filter web build` + `make generate` no-diff.
- **NO migration** — `vessel_types`/`vessel_type_fields` already exist (migration 0032), are seeded (0033 backfill + `SeedDefaults` on tenant create), and have `vessel_types.slug UNIQUE(tenant_id, slug)`. Phase 2 only adds queries/service/handlers/web that EDIT them.
- **The template is the permit-type builder** — read `backend/internal/permits/service.go` (`Create`/`Update`/`Delete`/`writeFields`/the `*Input` structs with `Fields *[]FieldInput` = nil-leave/non-nil-replace + slug `ErrInvalidSlug`/`ErrDuplicateSlug`), `backend/queries/permit_types.sql` (`UpdatePermitType` COALESCE / `DeletePermitType` / `DeletePermitTypeFields` / `GetPermitTypeBySlug`), `backend/internal/api/permit_handlers.go` (`CreatePermitType`/`UpdatePermitType`/`DeletePermitType` + 400/409 mapping + the `permitByID` re-read returning the full aggregate), and `web/src/pages/AdminPermitTypes.tsx` (the list→builder master-detail via `useListDetail`, the custom-fields editor, single atomic Save).
- **Phase-1a vessel field model (keep consistent):** field `type ∈ {text,number,date,select,boolean}` (matches `web/src/ui/DynamicField.tsx`'s `FieldKind`); `show ∈ {always,commercial}`; `requirement ∈ {optional,required,required_if_commercial}`; type-level `insurance_show ∈ {never,always,commercial}` + `insurance_required ∈ {optional,required,required_if_commercial}`. The built-in field catalog is `vessels/catalog.go`'s `builtinFields` (key→label/type/options) + `catalogLookup`. `MyVessels.tsx`'s `effVisible`/`effRequired` consume these — do NOT change the enum values.
- **Built-in integrity rules (server-enforced):**
  - **Built-in types** (`built_in=true`, the 7 seeded): editable name/active/insurance/fields, **slug immutable**, **cannot be deleted** (→ 409).
  - **Custom types** (`built_in=false`): fully editable incl. slug; deletable **unless in use** by a vessel (→ 409).
  - **Built-in fields** (in a type's schema, `built_in=true`, key ∈ catalog): the server **derives label/type/options from the catalog** (ignores client-sent values); HM controls only show/requirement/position/presence.
  - **Custom fields** (`built_in=false`): HM sets label/type/options; the field `key` = a slug of the label (server-derived if absent); duplicate keys within a type → 400.
- Reference skills: @superpowers:test-driven-development, @superpowers:subagent-driven-development.

---

## File Structure

| File | Responsibility | Task |
|------|----------------|------|
| `backend/queries/vessels.sql` (Modify) | `UpdateVesselType`, `DeleteVesselType`, `DeleteVesselTypeFields`, `GetVesselTypeBySlug`, `CountVesselsForType` | 1 |
| `backend/internal/db/gen/*` (Generated) | `make sqlc` | 1 |
| `backend/internal/vessels/types_admin.go` (Create) | admin reads (`ListAllTypes`, `GetTypeBySlug`, `BuiltInFields`) + `CreateType`/`UpdateType`/`DeleteType` + the field-write/validate helpers + errors | 2 |
| `backend/internal/vessels/types_admin_test.go` (Create) | service tests | 2 |
| `openapi/openapi.yaml` (Modify) | `AdminVesselType`, `AdminVesselTypeCatalog`, `BuiltInVesselField`, `VesselTypeInput`, `VesselTypeFieldInput`; `builtIn` on `VesselTypeField`; the 5 paths | 3 |
| `backend/internal/api/gen.go` + `packages/core/src/generated/schema.ts` (Generated) | `make generate` | 3 |
| `backend/internal/api/vessel_type_handlers.go` (Create) | `ListAdminVesselTypes`/`GetVesselTypeBySlug`/`CreateVesselType`/`UpdateVesselType`/`DeleteVesselType` + mappers | 4 |
| `backend/internal/api/router.go` (Modify) | wire the 5 routes | 4 |
| `backend/internal/api/vessel_types_e2e_test.go` (Create) | e2e | 4 |
| `web/src/pages/AdminVesselTypes.tsx` (Create) | the configurator UI | 5 |
| `web/src/pages/AdminVesselTypes.test.tsx` (Create) | integration test | 5 |
| `web/src/App.tsx` (Modify) | routes `/admin/vessel-types` + `/admin/vessel-types/:slug` | 5 |
| `web/src/pages/Harbor.tsx` (Modify) | "Vessel types" overlay link | 5 |
| `CLAUDE.md` (Modify) | document Phase 2 | 6 |

---

## Task 1: sqlc queries

**Files:** Modify `backend/queries/vessels.sql`; regenerate `backend/internal/db/gen/`.

- [ ] **Step 1: Add the queries** (after the existing vessel-type queries; mirror `permit_types.sql`):

```sql
-- name: GetVesselTypeBySlug :one
SELECT id, name, slug, position, built_in, active, insurance_show, insurance_required
FROM vessel_types WHERE slug = $1;

-- name: UpdateVesselType :exec
UPDATE vessel_types SET
  name               = COALESCE(sqlc.narg(name), name),
  slug               = COALESCE(sqlc.narg(slug), slug),
  position           = COALESCE(sqlc.narg(position), position),
  active             = COALESCE(sqlc.narg(active), active),
  insurance_show     = COALESCE(sqlc.narg(insurance_show), insurance_show),
  insurance_required = COALESCE(sqlc.narg(insurance_required), insurance_required)
WHERE id = sqlc.arg(id);

-- name: DeleteVesselType :exec
DELETE FROM vessel_types WHERE id = $1;

-- name: DeleteVesselTypeFields :exec
DELETE FROM vessel_type_fields WHERE vessel_type_id = $1;

-- name: CountVesselsForType :one
SELECT count(*) FROM vessels WHERE vessel_type_id = $1;
```

- [ ] **Step 2: Generate** — `cd /Users/arelenglish/Developer/harbor_master/backend && $(go env GOPATH)/bin/sqlc generate` (no `make sqlc` target — use `sqlc generate` from `backend/`). Confirm `UpdateVesselType`, `DeleteVesselType`, `DeleteVesselTypeFields`, `GetVesselTypeBySlug`, `CountVesselsForType` appear in `internal/db/gen/vessels.sql.go` (`UpdateVesselTypeParams` has `*string`/`*int32`/`*bool` narg fields).
- [ ] **Step 3: Compile** — `cd backend && go build ./...` → PASS.
- [ ] **Step 4: Commit** `backend/queries/vessels.sql` + `backend/internal/db/gen/`:

```bash
git add backend/queries/vessels.sql backend/internal/db/gen/
git commit -m "feat(vessels): sqlc queries for the vessel-type configurator (update/delete/by-slug/count)"
```

---

## Task 2: Service — type CRUD + admin reads

**Files:** Create `backend/internal/vessels/types_admin.go`, `backend/internal/vessels/types_admin_test.go`.

> Put the configurator code in a NEW file `types_admin.go` (the existing `service.go` is the boater/HM read side) — same `package vessels`, reuses the `Service`/`store`/`fromPgUUID`/the catalog. Do NOT redeclare `Service`/`NewService`.

- [ ] **Step 1: Write `types_admin.go`.** Errors + DTOs + the methods:

```go
package vessels

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/fields"
	"github.com/arelenglish/harbor_master/backend/internal/pgerr"
	"github.com/arelenglish/harbor_master/backend/internal/slug"
)

var (
	ErrInvalidSlug   = errors.New("invalid slug")
	ErrDuplicateSlug = errors.New("vessel type slug already in use")
	ErrBuiltInType   = errors.New("built-in vessel type cannot be modified that way")
	ErrTypeInUse     = errors.New("vessel type is in use by a vessel")
	ErrTypeNotFound  = errors.New("vessel type not found")
)

// AdminVesselType is the configurator's view of a type (all types incl. inactive, with
// per-field built_in + a vessel count for the delete guard).
type AdminVesselType struct {
	ID                uuid.UUID
	Name, Slug        string
	Position          int
	BuiltIn, Active   bool
	InsuranceShow     string
	InsuranceRequired string
	Fields            []AdminTypeField
	VesselCount       int
}
type AdminTypeField struct {
	Key, Label, Type, Show, Requirement string
	Options                             []string
	BuiltIn                             bool
}

// BuiltInField is one entry of the catalog menu the configurator offers when adding fields.
type BuiltInField struct {
	Key, Label, Type string
	Options          []string
}

type TypeFieldInput struct {
	Key, Label, Type, Show, Requirement string
	Options                             []string
	BuiltIn                             bool
}
type TypeCreateInput struct {
	Name, Slug                       string
	Active                           bool
	InsuranceShow, InsuranceRequired string
	Fields                           []TypeFieldInput
}
type TypeUpdateInput struct {
	Name, Slug                       *string
	Active                           *bool
	Position                         *int
	InsuranceShow, InsuranceRequired *string
	Fields                           *[]TypeFieldInput
}

// BuiltInFields exposes the catalog menu (the built-in field definitions).
func (s *Service) BuiltInFields() []BuiltInField {
	out := make([]BuiltInField, 0, len(builtinFields))
	for _, f := range builtinFields {
		out = append(out, BuiltInField{Key: f.Key, Label: f.Label, Type: f.Type, Options: f.Options})
	}
	return out
}

// ListAllTypes returns every type (active + inactive) with its field schema + a vessel count.
func (s *Service) ListAllTypes(ctx context.Context, tid uuid.UUID) ([]AdminVesselType, error) {
	var out []AdminVesselType
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		types, e := q.ListVesselTypes(ctx)
		if e != nil { return e }
		allFields, e := q.ListVesselTypeFields(ctx)
		if e != nil { return e }
		byType := map[uuid.UUID][]AdminTypeField{}
		for _, f := range allFields {
			byType[f.VesselTypeID] = append(byType[f.VesselTypeID], AdminTypeField{
				Key: f.FieldKey, Label: f.Label, Type: f.FieldType, Show: f.Show,
				Requirement: f.Requirement, Options: fields.DecodeOptions(f.Options), BuiltIn: f.BuiltIn,
			})
		}
		for _, t := range types {
			cnt, e := q.CountVesselsForType(ctx, t.ID)
			if e != nil { return e }
			at := AdminVesselType{
				ID: t.ID, Name: t.Name, Slug: t.Slug, Position: int(t.Position),
				BuiltIn: t.BuiltIn, Active: t.Active, InsuranceShow: t.InsuranceShow,
				InsuranceRequired: t.InsuranceRequired, Fields: byType[t.ID], VesselCount: int(cnt),
			}
			if at.Fields == nil { at.Fields = []AdminTypeField{} }
			out = append(out, at)
		}
		return nil
	})
	return out, err
}

// GetTypeBySlug resolves a slug to its full AdminVesselType (RLS-scoped) → ErrTypeNotFound.
func (s *Service) GetTypeBySlug(ctx context.Context, tid uuid.UUID, sl string) (AdminVesselType, error) {
	var found AdminVesselType
	var ok bool
	all, err := s.ListAllTypes(ctx, tid)
	if err != nil { return AdminVesselType{}, err }
	for _, t := range all {
		if t.Slug == sl { found, ok = t, true; break }
	}
	if !ok { return AdminVesselType{}, ErrTypeNotFound }
	return found, nil
}
```

Then the create/update/delete + the field writer/validator (same file):

```go
func (s *Service) CreateType(ctx context.Context, tid uuid.UUID, in TypeCreateInput) (uuid.UUID, error) {
	sl := slug.Slugify(in.Name)
	if in.Slug != "" {
		sl = strings.ToLower(strings.TrimSpace(in.Slug))
		if !slug.Valid(sl) { return uuid.Nil, ErrInvalidSlug }
	}
	if err := validateTypeCore(in.InsuranceShow, in.InsuranceRequired); err != nil { return uuid.Nil, err }
	prepared, err := prepareFields(in.Fields)
	if err != nil { return uuid.Nil, err }
	if strings.TrimSpace(in.Name) == "" { return uuid.Nil, ErrBadRequest }

	var id uuid.UUID
	e := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		n, err := q.CountVesselTypes(ctx)
		if err != nil { return err }
		newID, err := q.InsertVesselType(ctx, gen.InsertVesselTypeParams{
			TenantID: tid, Name: strings.TrimSpace(in.Name), Slug: sl, Position: int32(n),
			BuiltIn: false, InsuranceShow: in.InsuranceShow, InsuranceRequired: in.InsuranceRequired,
		})
		if err != nil { return err }
		id = newID
		return writeTypeFields(ctx, q, tid, newID, prepared)
	})
	if pgerr.IsUniqueViolation(e) { return uuid.Nil, ErrDuplicateSlug }
	return id, e
}

func (s *Service) UpdateType(ctx context.Context, tid, id uuid.UUID, in TypeUpdateInput) error {
	if in.InsuranceShow != nil || in.InsuranceRequired != nil {
		show, req := deref(in.InsuranceShow, "always"), deref(in.InsuranceRequired, "optional")
		if err := validateTypeCore(show, req); err != nil { return err }
	}
	var prepared []preparedField
	if in.Fields != nil {
		p, err := prepareFields(*in.Fields)
		if err != nil { return err }
		prepared = p
	}
	var sl *string
	if in.Slug != nil {
		v := strings.ToLower(strings.TrimSpace(*in.Slug))
		if !slug.Valid(v) { return ErrInvalidSlug }
		sl = &v
	}
	e := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		cur, err := q.GetVesselType(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) { return ErrTypeNotFound }
		if err != nil { return err }
		// Built-in types: slug immutable — drop a slug change rather than error.
		slugArg := sl
		if cur.BuiltIn { slugArg = nil }
		var pos *int32
		if in.Position != nil { v := int32(*in.Position); pos = &v }
		if err := q.UpdateVesselType(ctx, gen.UpdateVesselTypeParams{
			ID: id, Name: in.Name, Slug: slugArg, Position: pos, Active: in.Active,
			InsuranceShow: in.InsuranceShow, InsuranceRequired: in.InsuranceRequired,
		}); err != nil { return err }
		if in.Fields != nil {
			if err := q.DeleteVesselTypeFields(ctx, id); err != nil { return err }
			if err := writeTypeFields(ctx, q, tid, id, prepared); err != nil { return err }
		}
		return nil
	})
	if pgerr.IsUniqueViolation(e) { return ErrDuplicateSlug }
	return e
}

func (s *Service) DeleteType(ctx context.Context, tid, id uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		cur, err := q.GetVesselType(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) { return ErrTypeNotFound }
		if err != nil { return err }
		if cur.BuiltIn { return ErrBuiltInType }
		cnt, err := q.CountVesselsForType(ctx, id)
		if err != nil { return err }
		if cnt > 0 { return ErrTypeInUse }
		return q.DeleteVesselType(ctx, id) // fields cascade (FK ON DELETE CASCADE)
	})
}
```

The validation/field-prep helpers (pure; reuse `fields` for typing rules):

```go
type preparedField struct {
	Key, Label, Type, Show, Requirement string
	Options                             []string
	BuiltIn                             bool
}

func validateTypeCore(insuranceShow, insuranceRequired string) error {
	if !in3(insuranceShow, "never", "always", "commercial") { return ErrBadRequest }
	if !in3(insuranceRequired, "optional", "required", "required_if_commercial") { return ErrBadRequest }
	return nil
}

// prepareFields validates + normalizes the field set. Built-in fields derive label/type/
// options from the catalog (server integrity); custom fields use the input + a slug key.
// Rejects duplicate keys, invalid types/show/requirement, and select-without-options.
func prepareFields(in []TypeFieldInput) ([]preparedField, error) {
	out := make([]preparedField, 0, len(in))
	seen := map[string]bool{}
	for _, f := range in {
		if !in2(f.Show, "always", "commercial") { return nil, ErrBadRequest }
		if !in3(f.Requirement, "optional", "required", "required_if_commercial") { return nil, ErrBadRequest }
		pf := preparedField{Show: f.Show, Requirement: f.Requirement, BuiltIn: f.BuiltIn}
		if f.BuiltIn {
			cf, ok := catalogLookup(f.Key)
			if !ok { return nil, ErrBadRequest } // built-in key must be in the catalog
			pf.Key, pf.Label, pf.Type, pf.Options = cf.Key, cf.Label, cf.Type, cf.Options
		} else {
			label := strings.TrimSpace(f.Label)
			if label == "" { return nil, ErrBadRequest }
			ft := f.Type
			if !in5(ft, "text", "number", "date", "select", "boolean") { return nil, ErrBadRequest }
			key := strings.ToLower(strings.TrimSpace(f.Key))
			if key == "" || !slug.Valid(key) { key = slug.Slugify(label) }
			opts := f.Options
			if ft == "select" && len(opts) == 0 { return nil, ErrBadRequest }
			if ft != "select" { opts = nil }
			pf.Key, pf.Label, pf.Type, pf.Options = key, label, ft, opts
		}
		if seen[pf.Key] { return nil, ErrBadRequest } // duplicate field key in the type
		seen[pf.Key] = true
		out = append(out, pf)
	}
	return out, nil
}

func writeTypeFields(ctx context.Context, q *gen.Queries, tid, typeID uuid.UUID, fs []preparedField) error {
	for i, f := range fs {
		if err := q.InsertVesselTypeField(ctx, gen.InsertVesselTypeFieldParams{
			TenantID: tid, VesselTypeID: typeID, FieldKey: f.Key, Label: f.Label, FieldType: f.Type,
			Show: f.Show, Requirement: f.Requirement, Options: encodeOptions(f.Options),
			Position: int32(i), BuiltIn: f.BuiltIn,
		}); err != nil { return err }
	}
	return nil
}

func encodeOptions(opts []string) []byte {
	if opts == nil { opts = []string{} }
	b, _ := jsonMarshal(opts) // use encoding/json.Marshal
	return b
}
func in2(v, a, b string) bool        { return v == a || v == b }
func in3(v, a, b, c string) bool     { return v == a || v == b || v == c }
func in5(v, a, b, c, d, e string) bool { return v == a || v == b || v == c || v == d || v == e }
func deref(p *string, d string) string { if p != nil { return *p }; return d }
```

(Replace `jsonMarshal` with `encoding/json`'s `Marshal`; add the `encoding/json` import. `ErrBadRequest` already exists in `validate.go` — reuse it, do not redeclare.)

> **Note — `Active` on create:** `InsertVesselType`'s SQL hardcodes `active = true`, so a `POST` with `active:false` still creates an ACTIVE type (the flag only takes effect via a later `PUT`). This is intentional/acceptable (a brand-new type is active); the configurator UI just shows the Active toggle defaulting on for new types. Document it; don't special-case it.

- [ ] **Step 2: Write the tests — TWO files (the package split matters).** `service_test.go`/`seed_test.go` are `package vessels_test` (external — that's where `setup`/`typeIDBySlug` live), while `validate_test.go` is `package vessels` (internal — needed to call the unexported `prepareFields`). A single file can't do both. So:
  - **`types_admin_test.go` (`package vessels_test`)** — the INTEGRATION tests reusing `setup`/`SeedDefaults` (CreateType/UpdateType/DeleteType/ListAllTypes/GetTypeBySlug, the built-in/in-use guards).
  - The **`prepareFields` unit tests** go in the existing internal `validate_test.go` (`package vessels`) or a new `types_admin_internal_test.go` (`package vessels`): built-in field label/type overridden from the catalog; duplicate keys → `ErrBadRequest`; select-without-options → error; invalid type/show/requirement → error.

  Integration assertions: `ListAllTypes` returns all 7 seeded types with their fields + `BuiltIn=true` + vessel counts; `BuiltInFields()` returns the 11 catalog entries; **CreateType** a custom "Tall ship" type (slug derived; a custom field + a built-in field) → succeeds, appears in `ListAllTypes` with `BuiltIn=false`; duplicate slug → `ErrDuplicateSlug`; invalid insurance enum → `ErrBadRequest`; **UpdateType** a built-in type's fields (toggle a field's requirement; add a custom field) → the field set is replaced; a slug change on a built-in type is **ignored** (slug unchanged); **DeleteType** a custom type with no vessels → ok; a built-in type → `ErrBuiltInType`; a custom type that has a vessel → `ErrTypeInUse` (create a vessel on it first); unknown id → `ErrTypeNotFound`. `prepareFields`: built-in field label/type overridden from the catalog; duplicate keys → error; select-without-options → error.

- [ ] **Step 3: Run** — `cd /Users/arelenglish/Developer/harbor_master/backend && go test ./internal/vessels/ -timeout 300s` → PASS. `go build ./...`.

- [ ] **Step 4: Commit:**

```bash
git add backend/internal/vessels/types_admin.go backend/internal/vessels/types_admin_test.go
git commit -m "feat(vessels): configurator service — type CRUD, field-schema replace, built-in integrity"
```

---

## Task 3: OpenAPI — schemas + paths

**Files:** Modify `openapi/openapi.yaml`; regenerate.

- [ ] **Step 1: Add `builtIn` to the existing `VesselTypeField` schema** (additive optional — the boater form ignores it):

```yaml
        builtIn: { type: boolean, description: "true for catalog fields (label/type fixed); false for custom fields" }
```

- [ ] **Step 2: Add the new schemas:**

```yaml
    BuiltInVesselField:
      type: object
      required: [key, label, type]
      properties:
        key: { type: string }
        label: { type: string }
        type: { type: string, enum: [text, number, date, select, boolean] }
        options: { type: array, items: { type: string } }
    AdminVesselType:
      type: object
      required: [id, name, slug, position, builtIn, active, insuranceShow, insuranceRequired, vesselCount, fields]
      properties:
        id: { type: string, format: uuid }
        name: { type: string }
        slug: { type: string }
        position: { type: integer }
        builtIn: { type: boolean }
        active: { type: boolean }
        insuranceShow: { type: string, enum: [never, always, commercial] }
        insuranceRequired: { type: string, enum: [optional, required, required_if_commercial] }
        vesselCount: { type: integer, description: "vessels using this type (delete guard)" }
        fields: { type: array, items: { $ref: "#/components/schemas/VesselTypeField" } }
    AdminVesselTypeCatalog:
      type: object
      required: [types, builtInFields]
      properties:
        types: { type: array, items: { $ref: "#/components/schemas/AdminVesselType" } }
        builtInFields: { type: array, items: { $ref: "#/components/schemas/BuiltInVesselField" } }
    VesselTypeFieldInput:
      type: object
      required: [type, show, requirement, builtIn]
      properties:
        key: { type: string, description: "catalog key (built-in) or custom slug (optional; derived from label)" }
        label: { type: string }
        type: { type: string, enum: [text, number, date, select, boolean] }
        show: { type: string, enum: [always, commercial] }
        requirement: { type: string, enum: [optional, required, required_if_commercial] }
        options: { type: array, items: { type: string } }
        builtIn: { type: boolean }
    VesselTypeInput:
      type: object
      required: [name, active, insuranceShow, insuranceRequired, fields]
      properties:
        name: { type: string }
        slug: { type: string, description: "optional; derived from name; ignored for built-in types" }
        active: { type: boolean }
        position: { type: integer, description: "optional reorder" }
        insuranceShow: { type: string, enum: [never, always, commercial] }
        insuranceRequired: { type: string, enum: [optional, required, required_if_commercial] }
        fields: { type: array, items: { $ref: "#/components/schemas/VesselTypeFieldInput" } }
```

- [ ] **Step 3: Add the 5 paths** (`RequireAdmin`; mirror the `/admin/permit-types` paths):
  - `GET /admin/vessel-types` (`listAdminVesselTypes`) → `AdminVesselTypeCatalog` (200) / 401 / 403.
  - `GET /admin/vessel-types/by-slug/{slug}` (`getAdminVesselType`) → `AdminVesselType` (200) / 401 / 403 / 404.
  - `POST /admin/vessel-types` (`createVesselType`, body `VesselTypeInput`) → `AdminVesselType` (200) / 400 / 401 / 403 / 409.
  - `PUT /admin/vessel-types/{id}` (`updateVesselType`, body `VesselTypeInput`) → `AdminVesselType` (200) / 400 / 401 / 403 / 404 / 409.
  - `DELETE /admin/vessel-types/{id}` (`deleteVesselType`) → 204 / 401 / 403 / 404 / 409 (built-in or in-use).

- [ ] **Step 4: Generate + stubs** — `cd /Users/arelenglish/Developer/harbor_master && PATH="$(go env GOPATH)/bin:$PATH" make generate`. If `*Server` must satisfy the 5 new strict methods, add minimal stubs in a new `backend/internal/api/vessel_type_handlers.go` returning `nil, errors.New("not implemented")` (Task 4 replaces them). `cd backend && go build ./...`.
- [ ] **Step 5: Verify** — `make generate` again → no diff. `pnpm --filter web build` → PASS.
- [ ] **Step 6: Commit** `openapi/openapi.yaml` + `gen.go` + `schema.ts` + the stub file:

```bash
git add openapi/openapi.yaml backend/internal/api/gen.go packages/core/src/generated/schema.ts backend/internal/api/vessel_type_handlers.go
git commit -m "feat(vessels): OpenAPI for the vessel-type configurator (+ builtIn on VesselTypeField)"
```

---

## Task 4: Handlers + routes + e2e

**Files:** Modify `backend/internal/api/vessel_type_handlers.go` (replace stubs), `backend/internal/api/router.go`; Create `backend/internal/api/vessel_types_e2e_test.go`.

- [ ] **Step 1: Implement the handlers** (mirror `permit_handlers.go`; tenant via `adminTenant(ctx)`; map errors). Mappers `adminVesselTypeToAPI(vessels.AdminVesselType) AdminVesselType`, `builtInFieldToAPI`, and `buildVesselTypeInput(VesselTypeInput) (vessels.TypeCreateInput, bool)` + a `buildVesselTypeUpdate` variant. Error mapping: `ErrInvalidSlug`/`ErrBadRequest`→400, `ErrDuplicateSlug`→409, `ErrTypeNotFound`→404, `ErrBuiltInType`/`ErrTypeInUse`→409. **Re-read after write:** add a private handler helper `vesselTypeByID(ctx, tid, id) (AdminVesselType, error)` that calls `s.vessels.ListAllTypes(ctx, tid)` and finds the row by id (small N) → `adminVesselTypeToAPI` — exactly mirroring `permitByID` (`permit_handlers.go`). `CreateType` returns the new id; `UpdateType` uses `req.Id` from the path. (No new service get-by-id method/query needed.)
  - `ListAdminVesselTypes` → `{ types: ListAllTypes(...), builtInFields: BuiltInFields() }` → `AdminVesselTypeCatalog`.
  - `GetVesselTypeBySlug` → `GetTypeBySlug` (404 on `ErrTypeNotFound`).
  - `CreateVesselType`/`UpdateVesselType` → build input, call service, re-read the id → `AdminVesselType` 200.
  - `DeleteVesselType` → `DeleteType` → 204 (404/409 per the sentinels).

- [ ] **Step 2: Wire routes** in `router.go` inside the `RequireAdmin` group (next to `/admin/permit-types`):

```go
	r.Get("/admin/vessel-types", si.ListAdminVesselTypes)
	r.Get("/admin/vessel-types/by-slug/{slug}", si.GetVesselTypeBySlug)
	r.Post("/admin/vessel-types", si.CreateVesselType)
	r.Put("/admin/vessel-types/{id}", si.UpdateVesselType)
	r.Delete("/admin/vessel-types/{id}", si.DeleteVesselType)
```

- [ ] **Step 3: Write `vessel_types_e2e_test.go`** (mirror `permit_types_e2e_test.go` + the `setupMapAPI` admin fixture used by `admin_vessels_e2e_test.go`): as the tenant admin — `GET /admin/vessel-types` → 7 types (all built-in) + 11 builtInFields; `POST /admin/vessel-types` a custom type (a custom field + a built-in field) → 200 with `builtIn:false` + the fields; `PUT` a built-in type swapping a field's requirement + adding a custom field → 200, the field set replaced; `PUT` a built-in type with a changed slug → slug unchanged in the response; `DELETE` the custom type → 204; `DELETE` a built-in type → 409; create a vessel on a custom type then `DELETE` it → 409; an invalid body (bad insurance enum / select w/o options) → 400; a non-admin → 403; unauth → 401.

- [ ] **Step 4: Run** — `cd backend && go test ./internal/api/ -run "VesselType|Vessel" -timeout 300s` → PASS, then the full gate `go test ./... -timeout 360s`.

- [ ] **Step 5: Commit:**

```bash
git add backend/internal/api/vessel_type_handlers.go backend/internal/api/router.go backend/internal/api/vessel_types_e2e_test.go
git commit -m "feat(vessels): configurator handlers + routes + e2e"
```

---

## Task 5: Web — the configurator UI

**Files:** Create `web/src/pages/AdminVesselTypes.tsx`, `web/src/pages/AdminVesselTypes.test.tsx`; Modify `web/src/App.tsx`, `web/src/pages/Harbor.tsx`.

**Mirror `web/src/pages/AdminPermitTypes.tsx`** (list→builder master-detail via `useListDetail("/admin/vessel-types","slug")`, `useFormErrors`, single atomic Save → `returnToList()`), with these DIFFERENCES (consume `@harbor/core` types — `AdminVesselType`, `AdminVesselTypeCatalog`, `BuiltInVesselField`, `VesselTypeInput`):

- [ ] **Step 1: Write the failing test** `AdminVesselTypes.test.tsx` (mirror `AdminPermitTypes.test.tsx`): MSW `GET /admin/vessel-types` → `{ types: [a built-in Powerboat with 2 fields + insurance settings, a custom type], builtInFields: [the catalog menu] }`; `POST`/`PUT /admin/vessel-types` → an `AdminVesselType`. Tests: (a) clicking a type row opens the builder with its name + fields; (b) toggling a field's **Required** selector + Save sends a `PUT` with the updated `fields[].requirement` (assert via a capturing MSW handler) and returns to the list; (c) "New vessel type" → fill name + add a custom field → Save POSTs and returns to the list. Mount both routes (`/admin/vessel-types` + `/admin/vessel-types/:slug`).

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Write `AdminVesselTypes.tsx`:**
  - `usePageTitle(draft?.name || "Vessel types")` FIRST hook. Fetch `GET /admin/vessel-types` → `{ types, builtInFields }`.
  - **List view:** each type as a `RowLink` to `/admin/vessel-types/{slug}` showing name · field count · `built-in`/`custom` badge · `inactive` badge · `{vesselCount} vessels`; a delete button on **custom** types only (`builtIn:false`); a "New vessel type" button.
  - **Builder (`Draft`):** `{ id, name, slug, slugTouched, active, builtIn, insuranceShow, insuranceRequired, fields: EditorField[] }`. `EditorField = { key, label, type, show, requirement, options: string, builtIn }`. `blankDraft()` (custom, active, sensible insurance defaults, no fields); `toDraft(t: AdminVesselType)`.
    - **Identity:** Name input; **slug** input shown but **read-only when `builtIn`** (immutable); Active checkbox.
    - **Type-level insurance:** an **Insurance shown** select (never/always/commercial) + **Insurance required** select (optional/required/required_if_commercial).
    - **Field editor:** a list of the draft's fields, each row: label (read-only when `builtIn`, from catalog) + type (read-only when `builtIn`) + **Show** select (always/when commercial) + **Required** select (optional/required/required if commercial) + options input (custom select only) + up/down + remove. PLUS: an **"Add built-in field"** dropdown (the `builtInFields` NOT already on the type → add with default show=always/requirement=optional, builtIn=true) and an **"Add custom field"** button (a blank custom field: label/type/options + show/requirement, builtIn=false).
  - **Save:** validate (name non-empty; custom field labels non-empty; custom select needs options; slug format if custom + touched) via `useFormErrors`; build `VesselTypeInput { name, slug (omit for built-in), active, insuranceShow, insuranceRequired, fields: [{ key, label, type, show, requirement, options: splitCSV, builtIn }] }`; POST (new) / PUT (`{id}`); 200 → flash + refetch + `returnToList()`; 400 → field errors; 409 → slug error (or "in use"/"built-in" message for delete). Reuse `AdminPermitTypes`' error-handling shape.
  - **Delete** (custom only): `DELETE /admin/vessel-types/{id}` → refetch; 409 → flash "This type is in use by a vessel and can't be deleted."

- [ ] **Step 4: Route + nav.** `App.tsx`: add `<Route path="/admin/vessel-types" element={<RequireAdmin><AdminVesselTypes/></RequireAdmin>} />` + the `/:slug` variant (mirror `/admin/permit-types`); import `AdminVesselTypes`. `Harbor.tsx`: add `{isAdmin && (<Link to="/admin/vessel-types" className="block hover:underline" style={{ color: brand }}>Vessel types</Link>)}` next to "Permit types".

- [ ] **Step 5: Run** — `pnpm --filter web test -- AdminVesselTypes` → PASS; `pnpm --filter web test` (full) → PASS; `pnpm --filter web build` → PASS.

- [ ] **Step 6: Commit:**

```bash
git add web/src/pages/AdminVesselTypes.tsx web/src/pages/AdminVesselTypes.test.tsx web/src/App.tsx web/src/pages/Harbor.tsx
git commit -m "feat(web): vessel-type configurator (/admin/vessel-types)"
```

---

## Task 6: CLAUDE.md

**Files:** Modify `CLAUDE.md`.

- [ ] **Step 1:** Update the **"Vessels (built — Phase 1a + 1b)"** section → "Phase 1a + 1b + 2"; document the configurator: `GET /admin/vessel-types` (catalog: all types + each field schema + the built-in field menu), `GET …/by-slug/{slug}`, `POST/PUT/DELETE /admin/vessel-types/{id}` (the `internal/vessels` `CreateType`/`UpdateType`/`DeleteType` — atomic field-set replace mirroring the permit-type builder; server enforces built-in integrity: built-in field label/type from the catalog, built-in types' slug immutable + undeletable, delete-in-use → 409); web `AdminVesselTypes` (the builder — per-field Show/Required selectors + the type-level insurance settings + add built-in/custom fields), the Harbor overlay "Vessel types" link. Note Phase 1a's boater form picks up schema edits automatically (it renders from `GET /vessel-types`). Update the Roadmap (Phase 2 done — vessels fully delivered; remaining future: the mooring-application vessel-picker + auto reserved-radius seam). Terse, matching the file's style.
- [ ] **Step 2:** Re-read for accuracy (paths real). `cd backend && go build ./...` (no-op).
- [ ] **Step 3: Commit:**

```bash
git add CLAUDE.md
git commit -m "docs: document vessels Phase 2 (vessel-type configurator)"
```

---

## Final verification (before finishing the branch)

- [ ] `cd backend && go test ./... -timeout 360s` — all green (incl. the existing vessels/permits/isolation tests — confirm the new field on `VesselTypeField` didn't regress the boater `GET /vessel-types` / `MyVessels`).
- [ ] `pnpm --filter web test` + `pnpm --filter web build` — green.
- [ ] `make generate` — no diff.
- [ ] Manual smoke (post-deploy, tenant host as admin): `/admin/vessel-types` lists the 7 built-in types; open Powerboat → toggle a field's Required + Save → `/account/vessels` (as a boater) reflects it; add a custom type → it appears in the boater apply/vessel form; deleting a built-in type is blocked, an in-use custom type is blocked.

Then: @superpowers:finishing-a-development-branch (merge to master → push → Railway auto-deploys → verify on the **harbormaster.boats** custom domains).

> **Note:** No migration (read/write over Phase-1a's tables). After Phase 2, vessels is fully delivered; the only remaining vessel-adjacent work is the **future** mooring-application integration (vessel picker + auto reserved-radius from `length_ft`), which is a separate feature.
