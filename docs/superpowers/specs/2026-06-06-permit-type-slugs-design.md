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
- **Backfill** (per-tenant, slugify + collision suffix) in one statement:
  ```sql
  WITH s AS (
    SELECT id,
      regexp_replace(
        regexp_replace(lower(trim(name)), '[^a-z0-9]+', '-', 'g'),
        '(^-+|-+$)', '', 'g') AS base,
      tenant_id, created_at
    FROM permit_types
  ), n AS (
    SELECT id, tenant_id,
      NULLIF(base, '') AS base,
      row_number() OVER (PARTITION BY tenant_id, NULLIF(base,'') ORDER BY created_at, id) AS rn
    FROM s
  )
  UPDATE permit_types p SET slug =
    COALESCE(n.base, 'permit') || CASE WHEN n.rn > 1 THEN '-' || n.rn::text ELSE '' END
  FROM n WHERE p.id = n.id;
  ```
  (A name that slugifies to empty falls back to `permit`/`permit-2`…; the suffix disambiguates.)
  *Note:* the `regexp_replace` runs on `lower(...)` so the char class is `[^a-z0-9]`.
- Then `ADD CONSTRAINT permit_types_tenant_slug_key UNIQUE (tenant_id, slug)`.
- **Down:** drop the constraint + the column.
- **Built-in Mooring type:** the backfill slugifies its seeded name "Mooring permit" → `mooring-permit`.
  `permits.SeedMooringType` (new-tenant path) and the dev/prod SQL seeds
  (`backend/seed/*.sql`) must set `slug = 'mooring-permit'` on the inserted row going forward.
- Latest migration is 0030, so this is **0031**.

## 4. Slug rules (server is source of truth)

- **Format:** reuse the tenant regex `^[a-z0-9]+(?:-[a-z0-9]+)*$`. Add a shared `slugify(name)`
  Go helper (lowercase, non-`[a-z0-9]` runs → `-`, trim leading/trailing `-`; empty → `permit`)
  used by Create's derive path; a small TS mirror powers the builder's live suggestion.
- **Create** (`permits.Create`): if `slug` is provided, normalize + validate format; if omitted/empty,
  derive via `slugify(name)`. Either way, ensure per-tenant uniqueness — a duplicate (unique-violation)
  → **409** (`ErrDuplicateSlug`), a malformed explicit slug → **400** (`ErrInvalidSlug`). (Mirrors
  platform tenant-slug handling. The derive path may collide too → surface 409 so the HM picks another.)
- **Update** (`permits.Update`): `slug` is editable. Normalize + validate format + uniqueness
  **excluding self**. Renaming `name` leaves `slug` untouched (slug only changes when a different
  slug is explicitly sent). Same 400/409 mapping.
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
  inactive. New service `permits.GetApplyPermitTypeBySlug` (one `WithTenantTx`).
- Create/Update bodies carry `slug`; 409 on duplicate, 400 on bad format. (`buildPermitInput`
  validates format; the service handles derive + uniqueness.)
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
  - On successful **create**, navigate to the new `/admin/permit-types/{slug}`. On a slug **change**
    during update, navigate to the new slug. (Read the returned row's slug; don't assume the input.)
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
  type → `mooring-permit`; an all-symbols name → `permit`; down-reversibility test (sibling pattern).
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
