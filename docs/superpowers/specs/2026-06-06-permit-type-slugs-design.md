# Permit-type slugs + deep linking — design

**Date:** 2026-06-06
**Status:** Design (approved to write spec)
**Builds on:** the permit-type catalog (`internal/permits`) and the tenant-slug precedent
(`tenants.slug`, `/admin/tenants/by-slug/{slug}`, `Municipality.tsx`).

## 1. Summary

Give each permit type a URL **slug** (unique per municipality) so the HM and boaters can deep-link
to a specific type: `…/admin/permit-types/kayak-racks` (builder) and `…/apply/kayak-racks` (boater
apply form). Mirrors the existing tenant-slug pattern. The slug is auto-suggested from the name,
editable, and **stable across renames** so shared links keep working.

## 2. Locked decisions (with the user)

1. **Both admin + public apply** deep-linking (`/admin/permit-types/:slug` and `/apply/:slug`).
2. **Editable slug, stable on rename.** Auto-suggested from the name on create, shown as an
   editable field; renaming the type does NOT change the slug. Unique per municipality.
3. **Slug-aware same page** — keep the list + inline builder; make it URL-aware (minimal refactor),
   no separate detail page.

## 3. Data model (migration 0031)

`permit_types` gains `slug`:
- `ADD COLUMN slug text NOT NULL DEFAULT ''` (temporary default so the add succeeds on existing
  rows), **backfill**, then `ALTER COLUMN slug DROP DEFAULT` (every future insert must supply one).
- **Backfill** (per-tenant, slugify + collision suffix). A single `row_number()` UPDATE is NOT
  safe — it only disambiguates within one base-partition and can still emit cross-partition
  duplicates (e.g. a type literally named "Permit" → `permit` colliding with an all-symbols name's
  `permit` fallback; or an explicit name "Kayak Rack 2" → `kayak-rack-2` colliding with a second
  "Kayak Rack" suffixed to `kayak-rack-2`), which would fail the `UNIQUE` add. Use a procedural
  loop that checks each candidate against **all already-assigned** slugs in the tenant (runs once,
  catalog-sized):
  ```sql
  DO $$
  DECLARE r record; base text; cand text; i int;
  BEGIN
    FOR r IN SELECT id, tenant_id, name FROM permit_types ORDER BY tenant_id, created_at, id LOOP
      base := regexp_replace(regexp_replace(lower(trim(r.name)), '[^a-z0-9]+', '-', 'g'),
                             '(^-+|-+$)', '', 'g');
      IF base = '' THEN base := 'permit'; END IF;
      cand := base; i := 1;
      WHILE EXISTS (SELECT 1 FROM permit_types p
                    WHERE p.tenant_id = r.tenant_id AND p.slug = cand AND p.id <> r.id) LOOP
        i := i + 1; cand := base || '-' || i::text;
      END LOOP;
      UPDATE permit_types SET slug = cand WHERE id = r.id;
    END LOOP;
  END $$;
  ```
  (Already-processed rows carry their assigned slug; unprocessed rows are `''`, which never matches
  a non-empty `cand` — so the EXISTS check correctly sees all prior assignments. No cross-partition
  duplicate is possible.)
- Then `ADD CONSTRAINT permit_types_tenant_slug_key UNIQUE (tenant_id, slug)`.
- **Down:** drop the constraint + the column.
- **Built-in Mooring type:** the backfill slugifies its seeded name "Mooring permit" → `mooring-permit`.
  `permits.SeedMooringType` (new-tenant path) and the dev/prod SQL seeds
  (`backend/seed/*.sql`) must set `slug = 'mooring-permit'` on the inserted row going forward.
- **Do NOT retro-edit migration 0025** (or any applied migration). 0025's permit_types INSERT/backfill
  needs no slug — 0031's temporary `DEFAULT ''` + the backfill covers every row that exists when 0031
  runs. The only INSERT sites to update are the live code paths: the `CreatePermitType` query (+ its
  two callers `permits.Create` and `permits.SeedMooringType`) and `backend/seed/{seed,prod_ptown}.sql`.
- Latest migration is 0030, so this is **0031**.

## 4. Slug rules (server is source of truth)

- **Format:** reuse the tenant regex `^[a-z0-9]+(?:-[a-z0-9]+)*$`. Add a shared `slugify(name)`
  Go helper (lowercase, non-`[a-z0-9]` runs → `-`, trim leading/trailing `-`; empty → `permit`)
  used by Create's derive path; a small TS mirror powers the builder's live suggestion.
- **409/400 plumbing is net-new in the permits package** (it currently `return err` raw — the
  `isUniqueViolation`/`23505` check + `ErrConflict`/`ErrInvalidSlug` sentinels live only in
  `internal/platform/service.go`). Add to `internal/permits`: `ErrDuplicateSlug` + `ErrInvalidSlug`
  sentinels and a `23505` unique-violation check (extract a tiny shared helper or copy the pattern),
  and wire `CreatePermitType`/`UpdatePermitType` handlers to map them to **409**/**400**. Add the
  **409** response to BOTH the POST and PUT `/admin/permit-types` operations in OpenAPI; regenerate.
- **Create** (`permits.Create`): if `slug` is provided, normalize + validate format (400 on
  malformed); if omitted/empty, derive via `slugify(name)`. A per-tenant duplicate → **409** (the
  DB unique constraint raises 23505; map it). The derive path may also collide → 409 so the HM picks
  another (the web surfaces it inline on the slug field — see §6).
- **Update** (`permits.Update`): `slug` is editable. Normalize + validate format. **Rely on the DB
  `UNIQUE(tenant_id, slug)` constraint** for uniqueness (a row never conflicts with itself, so
  re-saving an unchanged slug is fine — do NOT hand-roll an "exclude-self" pre-check, which would
  false-positive). 23505 → 409, malformed → 400. Renaming `name` leaves `slug` untouched (the slug
  column is only written to whatever the input carries; the builder always sends the current slug).
- Slug is **never empty** post-migration; the unique constraint is the DB backstop.

## 5. API

- `PermitType` + `PermitTypeInput` gain `slug` (string; on input optional — omitted ⇒ derived).
- **Admin by-slug:** `GET /admin/permit-types/by-slug/{slug}` (`auth.RequireAdmin`) → the full
  `PermitType` aggregate (core + fields + spots + the capacity/waitlist + sold/waiting counts), 404
  if unknown. New `GetPermitTypeBySlug :one` query (RLS-tenant-scoped) + `permits.GetBySlug` +
  handler. Mirrors `GetTenantBySlug`. (Placed under `by-slug/` to leave room for a future `/{id}`.)
- **Public apply by-slug:** `GET /apply/permit-types/by-slug/{slug}` (`tenancy.RequireTenant`, auth
  optional → 404 at the apex) → a single `ApplyPermitType` (the same shape `ListApplyPermitTypes`
  returns, incl. availability + only-available spots), **active types only**; 404 if unknown or
  inactive. The availability/only-available-spots computation is currently inlined in
  `ListApplyPermitTypes`'s loop — **extract a `assembleApplyPermitType(q, row, fields, spots)` helper**
  and have both the list and the new `permits.GetApplyPermitTypeBySlug` (one `WithTenantTx`) call it,
  so the two paths can't drift.
- **`PUT /admin/permit-types/{id}` now returns 200 + the updated `PermitType`** (it returns 204 today
  — there's no body to read the new slug from). Mirror the create handler's `permitByID` load so the
  web can navigate to the (possibly changed) slug after save. Update OpenAPI (200 response + the new
  409) and regenerate.
- Create/Update bodies carry `slug` (optional on input — omitted ⇒ derived); 409 on duplicate, 400 on
  bad format. (`buildPermitInput` validates format when present; the service derives + relies on the
  DB constraint for uniqueness.)
- Regenerate both ends; `git diff` clean.

## 6. Web (slug-aware, minimal refactor)

- **Routes** (`web/src/App.tsx`): add `/admin/permit-types/:slug` (`RequireAdmin`, → `AdminPermitTypes`)
  and `/apply/:slug` (tenant, no auth, → `Apply`). The base `/admin/permit-types` and `/apply` stay.
- **`pages/AdminPermitTypes.tsx`** (list + inline builder, made URL-aware):
  - Read `useParams().slug`. When present, open that type's editor (find it in the already-fetched
    list, or fetch by-slug) by setting the draft; when absent, the builder is closed/the "New" flow.
  - The "edit" action on a list row **navigates** to `/admin/permit-types/{slug}` (URL reflects the
    selection; browser back works). Cancel/close navigates back to `/admin/permit-types`.
  - The builder gains an editable **Link / slug** field (with a small URL preview). When creating a
    NEW type, it auto-fills from the name via the TS `slugify` **only while the user hasn't edited it**
    (a "touched" flag); on an existing type it shows the saved slug and is left alone on rename.
  - On successful **create** and **update**, read the slug from the **returned `PermitType`** (create
    already returns it; update now returns 200 + the row per §5) and navigate to
    `/admin/permit-types/{slug}` — so a changed slug updates the URL without assuming the input.
  - **Surface a 409 inline** on the slug field ("That link is already taken — pick another") instead
    of a generic error, since a duplicate/derived-collision slug is the expected validation failure.
  - `usePageTitle` reflects the open type's name when a slug is active (else "Permit types").
- **`pages/Apply.tsx`** (made URL-aware):
  - Read `useParams().slug`. When present, fetch that type via the apply by-slug endpoint and open
    its apply form directly (expanded), instead of requiring a click. The built-in **Mooring** type
    (`spatialMode:"mooring"`) hands off to the map flow exactly as the list does today. Unknown /
    inactive slug → a friendly "That permit type isn't available" with a link back to `/apply`.
  - Each apply card gets a shareable per-type link (`/apply/{slug}`).
  - `usePageTitle` reflects the type name when a slug is active.

## 7. Testing

- **Migration 0031:** backfill slugifies names + disambiguates collisions per tenant; the Mooring
  type → `mooring-permit`; an all-symbols name → `permit`; **the cross-partition collision cases**
  (a type named "Permit" + an all-symbols type in the same tenant → `permit`/`permit-2`; a "Kayak
  Rack 2" + two "Kayak Rack" → `kayak-rack-2`/`kayak-rack`/`kayak-rack-3` with no duplicate) so the
  `UNIQUE` add succeeds; down-reversibility test (sibling pattern).
- **Service/handler (`permit_types_e2e_test.go` + unit):** create with an explicit slug; create with
  derived slug (omitted); duplicate slug → 409; malformed slug → 400; update changes the slug; a
  **rename leaves the slug unchanged**; per-tenant uniqueness (two tenants both hold `mooring-permit`
  — RLS); `GET /admin/permit-types/by-slug/{slug}` returns the aggregate / 404 unknown; non-admin → 403.
- **Apply by-slug:** active type → 200 with the ApplyPermitType; inactive/unknown → 404; apex → 404.
- **Seeds:** `SeedMooringType` + the demo seeds set `slug='mooring-permit'`; a freshly-created tenant's
  Mooring type has the slug.
- The cross-tenant **isolation test** stays green; Slices 1–3 + the permit/apply suites stay green.

## 8. Files (indicative)

- `backend/migrations/0031_permit_type_slugs.{up,down}.sql`, `backend/sqlc.yaml`.
- `backend/queries/{permit_types,applications}.sql` (slug in List/Create/Update; `GetPermitTypeBySlug`;
  the apply by-slug read), `backend/internal/permits/service.go` (slug on the DTO/inputs, `slugify`,
  derive+validate+uniqueness, `GetBySlug`, `GetApplyPermitTypeBySlug`), `backend/internal/api/permit_handlers.go`
  + `router.go` (the two by-slug routes; slug in map + validation), `openapi/openapi.yaml` + regen.
- `backend/internal/permits/seed*.go` / `backend/seed/*.sql` (Mooring slug).
- `web/src/App.tsx`, `web/src/pages/{AdminPermitTypes,Apply}.tsx`, a tiny `slugify` TS util.
- `CLAUDE.md` (permit-types + apply sections: slugs + the two deep-link routes/endpoints).

## 9. Out of scope / future

- Slug **history / redirects** for a changed slug (we keep links stable by not auto-changing on
  rename; a deliberate slug change still breaks old links — no redirect table for now).
- Slugs for other entities (mooring fields, restricted areas) — not requested.
- Public per-type SEO/OG cards keyed by slug (the per-municipality OG image already exists; a
  per-permit-type variant is future).

## 10. Definition of done

Every permit type has a unique-per-municipality slug (auto-suggested, editable, stable on rename).
`…/admin/permit-types/{slug}` opens that type's builder and the URL reflects the selection;
`…/apply/{slug}` opens that type's apply form (Mooring hands off to the map); both 404/redirect
gracefully on an unknown slug. Create/update validate the slug (409 duplicate, 400 malformed). The
built-in Mooring type and all seeds carry a slug, the isolation test stays green, and CLAUDE.md is
updated.
