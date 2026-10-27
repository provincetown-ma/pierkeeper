# Platform console

> Moved from `AGENTS.md` on October 26, 2026, without changes. `AGENTS.md` keeps
> the rules for every change and an index of these files. Update this file in the same
> change as the code it describes (convention #12).

## Platform console (built)

Super-admin (apex) management of municipalities — replaces the SQL bootstrap for tenant
creation (`internal/platform`).

- **Super-admin only.** Endpoints are guarded by `auth.RequireSuperAdmin` (platform realm),
  a stricter group nested inside the `RequireAdmin` admin routes. Tenant admins get 403.
- **Non-tenant tables, no RLS.** `tenants`/`tenant_domains`/`platform_audit_log` are
  platform-level, so the service uses `store.Queries()` / new `store.WithTx` (plain tx) —
  **never** `WithTenantTx`. A municipality's *admins* live in the RLS'd `users` table, so
  the detail view reads them via the auth service (`WithTenantTx`). Cross-tenant counts on
  RLS'd tables would return 0 as `harbor_app`, so the list intentionally avoids them.
- **Endpoints:** `GET/POST /admin/tenants`, `GET/PATCH /admin/tenants/{id}` (slug is
  **immutable**), `POST /admin/tenants/{id}/domains`, `DELETE …/domains/{domainId}`,
  `POST …/domains/{domainId}/primary`, `PUT /admin/tenants/{id}/location` (sets the harbor
  map start view — center+zoom — in that tenant's `harbor_settings` via `WithTenantTx`,
  preserving radius/visibility). First-admin invite **reuses** `POST /admin/users`
  with `tenantSlug`. `GET /admin/tenants/by-slug/{slug}` fetches detail by the (immutable)
  slug so the console can use slug URLs. Server validates slug `^[a-z0-9-]+$` + hostname
  format; duplicate slug/hostname → 409 (unique-violation), unknown id/slug → 404.
- **Audit (convention #11):** every platform mutation writes a `platform_audit_log` row
  (migration 0018; no RLS): actor admin id + email snapshot, action, tenant_id, jsonb
  detail. `harbor_app` is auto-granted via 0005's `ALTER DEFAULT PRIVILEGES`. No audit
  *viewer* UI yet — that belongs to the dedicated audit-log deliverable.
- **Web (apex, `RequireSuperAdmin`):** `pages/Municipalities.tsx` (`/admin/municipalities`,
  list + create + sign-out) and `pages/Municipality.tsx` (`/admin/municipalities/{slug}`,
  branding + **harbor location** + domains + admins; fetched by slug). Both screens use the
  reusable `map/LocationPicker.tsx` (a `HarborMap` with `layers="none"` + a fixed center pin →
  center+zoom). **Apex root
  behavior:** logged-out → the marketing `Landing`; a signed-in super-admin is redirected to
  `/admin/municipalities` (see `Root` in `App.tsx`). Tenant hosts' root is unchanged (map).
- **MapLibre maps are created ONCE** (`map/useBaseMap.ts`, used only by `HarborMap`): the map is
  created the first time its start view is known, never again, and handlers read live values via
  refs — recreating a map on every edit/refetch reset the view to its start position.
- **Reachability is operational:** the console records `tenant_domains`; serving a new host
  still needs DNS + a Railway custom domain (in dev, a `*.localhost` host).
