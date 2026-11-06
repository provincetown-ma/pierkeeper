# One host, towns by path (design)

Date: 2026-11-05. Status: built on branch `one-host` (through commit 618cf89, 2026-11-06); not yet on staging.
The design was approved in brainstorming and passed spec review. Piece 1 of 5 of the
"one platform, many towns" change. The other pieces follow in their own specs:
the landing by role, the regional map with municipality boundaries, the town-waters
fence for the harbormaster, and applying anywhere with one account.

## Why

Today each municipality is served on its own hostname, such as
`provincetown.harbormaster.boats`. The hostname is a `tenant_domains` row. A person who
signs in at the apex must be handed off to a town host with a one-time token, because the
session cookie is bound to one host. A regional map that shows every town, and a landing page
that depends on the person's role, both need one place where one session sees every town.

The product has not launched. Old links do not need to keep working.

**Supersedes** the design of 2026-10-29 on the branch `one-app`
(`docs/superpowers/specs/2026-10-29-one-host-design.md`, issue #263, and its phase-1 plan).
That design kept the town hosts beside the paths, added a `tenants.path_name` column, put the
API under `/api/v1/towns/{town}/…` and redirected old hosts forever. The decisions of
2026-11-05 are simpler: the slug is the address, a town has no host of its own, the API lives
under the town path, and old links do not matter.

## Decisions

1. **One host.** The platform has one hostname, the configured `PLATFORM_HOST`
   (`harbormaster.boats` in production, `staging.harbormaster.boats` in staging). A
   municipality lives under a path: `/provincetown`.
2. **The town prefix is stripped at the edge.** A path resolver reads the first path segment,
   sets the tenant in the context, and removes the segment from the request path. Handlers,
   the router's groups, the API contract and the page route table do not change.
3. **A municipality can no longer use a domain of its own.** The `tenant_domains` table, its
   queries, its three console endpoints and the console's domain section go away.
4. **Sign-in lives only at the root.** `/login`, `/register`, `/set-password`, `/reset` and
   `/verify-email` exist once. One session cookie covers the root and every town. The
   cross-host handoff goes away.
5. **A slug may not equal a root path.** A reserved list protects the root pages and the
   server paths.
6. **Any other host redirects to the platform host.** This retires the subdomains before
   the DNS and Railway records change.

## 1. URLs

| What | Before | After |
|---|---|---|
| Provincetown's harbor page | `https://provincetown.harbormaster.boats/` | `https://harbormaster.boats/provincetown` |
| Its admin | `https://provincetown.harbormaster.boats/admin/harbor` | `https://harbormaster.boats/provincetown/admin/harbor` |
| Its API | `https://provincetown.harbormaster.boats/api/v1/map` | `https://harbormaster.boats/provincetown/api/v1/map` |
| Sign-in | on each host | `https://harbormaster.boats/login` only |
| The platform console | `https://harbormaster.boats/admin/municipalities` | unchanged |
| The marketing landing | `https://harbormaster.boats/` | unchanged |
| Local development | `http://provincetown.localhost:5173/` | `http://localhost:5173/provincetown` |

A bare `/provincetown` is the town's root: it opens the harbor map focused on Provincetown's
waters, at the town's saved center and zoom, exactly as the town's old host root did. A
trailing slash is accepted and treated the same.

## 2. Resolution on the server

`tenancy.PathResolver` replaces `tenancy.HostResolver`. The `Resolver` interface does not
change. For each request:

1. Take the first segment of `r.URL.Path`.
2. If the segment is empty or reserved (section 3), the request is in platform context.
3. Look the segment up by `tenants.slug` (`GetTenantBySlug`). No row: platform context,
   with one exception. When the second segment is `api`, the resolver answers 404 with an
   `ErrorResponse` ("No such municipality.") and stops. Without this rule
   `/foo/api/v1/tenant` would fall through to the SPA fallback and answer HTML with 200. The
   API never answers HTML. Mechanism: the resolver returns the sentinel
   `tenancy.ErrNoSuchMunicipality`, and `tenancy.Middleware` writes the 404 JSON body for
   that error only (`tenancy` cannot import `api`, so it writes `{"message":"..."}` itself).
   Any other error keeps today's 502, so a database failure is never reported as a missing
   town.
4. A row: set the tenant in the context, and strip the segment from `r.URL.Path` and
   `r.URL.RawPath`, so `/provincetown/api/v1/map` routes as `/api/v1/map` and
   `/provincetown` routes as `/`.

The lookup is cached in memory for 60 seconds per slug, with a negative cache for unknown
segments, because the resolver runs on every request. A new municipality is reachable within
one minute. The cache is a value on the resolver, so tests set a zero duration. The cache is
bounded: a first segment longer than 80 characters is never a town and is never looked up,
and the cache holds at most 1024 entries (a full cache drops its expired entries, and when
it is still full it does not store the new one). Without the bound, a scan of random slugs
would grow the map until the process restarts.

The resolver is the only code that reads the slug from the URL. Handlers keep calling
`tenancy.FromContext`. `tenancy.RequireTenant` does not change. Convention 4 is reworded:
"The tenant comes from the resolved URL path only. Never from a client id, header or body.
Handlers use `tenancy.FromContext`; they MUST NOT read the `Host` header or the URL path."

**Other hosts.** `redirectToCanonicalHost` changes its rule: when `PLATFORM_HOST` is set and
the request host is not it, redirect to `https://PLATFORM_HOST` with the same path and query,
301 for GET and HEAD, 308 for other methods. One rule, no mapping of a subdomain label to a
slug: `provincetown.<host>/admin/harbor` lands on `<host>/admin/harbor`, which is acceptable
because old links need not survive. Exempt: development hosts (`localhost`, `127.0.0.1`,
`*.localhost`, `*.railway.internal`) and the path `/api/v1/health`, because Railway's health
check arrives with Railway's own `Host` header and must get 200. `CANONICAL_HOST_ALIASES`
goes away.

**The platform host in a PR preview.** A preview is reached on `RAILWAY_PUBLIC_DOMAIN`, and
its `PLATFORM_HOST` is inherited from staging. Today the preview seed makes the public domain
a tenant host; that mechanism goes away with `tenant_domains`. Instead `cmd/server` uses
`RAILWAY_PUBLIC_DOMAIN` as the platform host when `previewdb.IsPreview` is true, the same way
it already overrides the banner in a preview. The override sets both copies of the value:
`cfg.PlatformHost` and `config.TestLogin.PlatformHost`, which `main.go` passes separately,
and it runs before the compliance service and the OpenID issuer read the host.
`previewdb.ensureDomain`, `PREVIEW_TENANT_SLUG` and the preview-host assertions in
`previewdb/seed_integration_test.go` and `previewdb_test.go` go away. A preview serves its
demo towns at `/provincetown` and `/gloucester`.

**The request base.** `HostMiddleware` becomes `BaseMiddleware`. It records the request's
public base URL in the context: scheme, host and `/<slug>` in a town; scheme and host alone
at the root. `hostFrom(ctx)` becomes `baseFrom(ctx)`. Its 24 handler call sites change in
the same step, because the value changes from a bare host to a base URL with a scheme. The
link-building contracts change with it (section 6).

## 3. Reserved first segments

The list, defined once in `backend/internal/tenancy/reserved.go` and once in
`web/src/tenant/reserved.ts`:

```
api assets fonts oidc og-image.png
login register set-password reset verify-email
admin account applications permits invoices checkout
available apply inventory waitlists
municipalities platform compliance
www staging app harbor harbormaster harbors towns chart about help docs static new t
product people insurance vessels messages payments accounting issue sell activity setup
inventory-records
```

The last two lines hold names kept for later pages, among them the routes that the `one-app`
branch adds, so a town created today cannot collide with them when that work merges.

- `platform.Service.Create` refuses a reserved slug with `ErrInvalidSlug`, and the console
  shows the field error "This name is reserved."
- A backend test fails when the first segment of any `webui.routeTable` entry, or of any
  route in the web's `App.tsx`, is missing from the Go list.
- A web test fails when the two lists differ. The test reads the Go file as text, in the
  style of `map/oneMap.test.ts`.

The live slugs are not reserved. On 2026-11-05 production used `provincetown` and staging used
`ptown` and `wellfleet`. Migration 0107 renames `ptown` to `provincetown` when that slug is free,
so the address is `/provincetown` on staging, in production and in every local database.

**The demo slug.** The demo seed (`backend/seed/seed.sql`) creates Provincetown with the slug
`ptown`. It changes to `provincetown`, so local development, the PR previews and staging all
use the same address. `previewdb.DefaultTenantSlug` goes away with the preview host
(section 2). The seed stops inserting `tenant_domains` rows.

## 4. The web app

**Context on load.** `web/src/tenant/base.ts` exports `tenantSlugFromPath(pathname)`: the
first segment, or `null` when it is empty or reserved. `main.tsx` computes the slug once and
mounts `<BrowserRouter basename={slug ? "/" + slug : "/"}>`. The shared API client's base
becomes `basePath + "/api/v1"`, where `basePath` is `""` at the root and `"/" + slug` in a
town. Both the client in `auth/csrf.ts` and the one in `TenantThemeProvider.tsx` use it.

**The tenant.** `TenantThemeProvider` calls `GET /tenant` through the town's API base, as
today. At the root the call is skipped and the tenant is `null`. In a town, a 404 means an
unknown slug (the resolver's rule in section 2), and the app renders a "No such
municipality" page with a link to the root. The page sets its title with `usePageTitle`.

**Links.** Every page link and `navigate` call stays as written. React Router's `basename`
resolves `to="/admin/harbor"` to `/provincetown/admin/harbor`. The nav data in
`nav/navLinks.ts` does not change.

**The root.** The `Root` route keeps its three states: a town shows `Harbor`; the root shows
`Landing` when signed out and the chooser when signed in. The chooser (`ChooseMunicipality`)
becomes a list of plain `<Link to="/<slug>">` entries. It needs `reloadDocument`, because the
link leaves the router's base path. A super admin also sees a link to the platform console.
The handoff function in `AuthProvider` goes away.

**The browser origin.** A new helper `web/src/lib/appBase.ts` exports `appBase()`: the
origin plus the base path. The direct uses of `window.location.origin` in the source (15 in
non-test files) change to it: the depth and sonar tile URLs in `map/harborLayers.ts`,
`lib/postForm.ts`, `lib/uploadForm.ts`, `ui/DocumentField.tsx`,
`people/PersonPhotoPicker.tsx`, `pages/AdminHarbor.tsx`, `compliance/EvidencePage.tsx`, and
the copy-link button in `inventory/InventoryNodePanel.tsx`. The error reporter keeps its
root endpoint `/api/v1/client-errors`, since an error can come from either context. The
`reload()` in `ErrorBoundary` is unchanged. The same helper file also builds every relative
API path (`apiPath`): the bare `/api/v1/...` strings used today as an `href`, an `<img src>`
or an upload path would resolve against the document to the ROOT API in a town, where the
server answers 404. Two guard tests in `lib/appBase.test.ts` fail on any
`window.location.origin` outside `lib/appBase.ts` and `lib/errorReporter.ts`, and on any
bare `/api/v1` literal outside those two files and the two API clients.

**Sign-in from a town.** The guards redirect to `/login?next=<path>` as today. The `next`
value is the full path with the slug, for example `/provincetown/admin/harbor`, built from
`window.location.pathname`, not from the router's location, which omits the base. The
sign-in page at the root navigates to `next` with `window.location.assign`, because the
destination is outside the root router's base. `safeNext` keeps rejecting anything that is
not a path. The "Sign in" link in `permitform/ApplyQuickForm.tsx` already builds `next` from
`window.location.pathname`. The sign-in, register, set-password, reset and verify-email
routes are removed from the town context; a town path such as `/provincetown/login`
redirects to `/login?next=/provincetown`.

**Local development.** The Vite proxy forwards `/api` and any `/<segment>/api` path to the
backend. `ALLOWED_ORIGINS` becomes `http://localhost:5173`. The demo URLs in the docs become
`http://localhost:5173/provincetown` and `http://localhost:5173/gloucester`.

## 5. One session, sign-in at the root

- The session cookie keeps its settings: no `Domain`, `Path=/`, `SameSite=Lax`. With one
  host it covers the root and every town.
- `resolvePrincipal` keeps loading the identity plus the membership for the request's tenant.
  At the root the principal has no membership. In a town it has that town's membership.
- `GET /auth/memberships` returns `slug` instead of `host`. `GET /auth/known-municipalities`
  returns `slug` instead of `host`. The `Membership` and `KnownMunicipality` schemas change.
- Removed: `POST /auth/handoff`, `GET /auth/accept`, `auth.Service.CreateHandoff`,
  `ConsumeHandoff`, `ConsumeTestHandoff`, `queries/handoff.sql`, the `auth_handoff_tokens`
  table, and the `?handoff=invalid` message on the sign-in page.
- The test sign-in (`docs/architecture/auth.md`, "Test sign-in") used the handoff to carry
  its grant to a town host. The grant now lives in the one session, so the handoff fields go.
  Its host check compares against `PLATFORM_HOST`, which is unchanged. Its account picker
  lists accounts by the resolved tenant: a town lists that town's harbormasters and boaters,
  the root lists platform admins only. Because the sign-in page now lives only at the root,
  the picker takes the town from the `next` path: when `next` starts with a known slug, the
  page lists and selects through `/<slug>/api/v1/auth/test-login/users` and `/select`;
  otherwise it uses the root endpoints. The reviewer reaches a town's picker by opening the
  town first, for example `/provincetown/admin`, which redirects to
  `/login?next=/provincetown/admin`.

## 6. Links that leave the app

One server helper builds a municipality's public base:
`tenancy.BaseURL(platformHost, slug)` = `https://<platformHost>/<slug>`, or `http://` for a
development host, the rule `webOrigin` in `finance_handlers.go` uses today. `webOrigin` is
removed in its favor. `applications.Service`, `messaging.Service` and `auth.Service` do not
hold the platform host today; each constructor takes a `tenantBase func(slug string) string`
built in `cmd/server/main.go` from `tenancy.BaseURL`, so the host lives in one place.

**The link-building contracts change from a host to a base URL.** Today each builder takes a
bare host and adds the scheme itself. Each now takes a base URL with the scheme and the
town path, and adds only the page path:
`auth.LinkBuilder` becomes `func(base, path, rawToken string) string` (built in
`cmd/server/main.go`); `applications.NewService` takes `resetLink func(base string) string`;
`applications.SubmitInput.Host` becomes `Base`; and every other service input that carried a
host carries a base. Without this, a base with a scheme would be prefixed twice.

- `GetTenantPrimaryHost` goes away. Its callers read the tenant's slug instead:
  `applications.tenantHost` becomes `tenantBase` (used by the invoice, refund, vessel,
  purchase-receipt and bank-failure emails and the message notice),
  `messaging.Service` for the "Read it in your account" button, `auth.Service.TenantHost`
  becomes `TenantBase` for claim links, and `admin_handlers.go` uses it for the invite link.
- The handlers that passed `in.Host` to a service pass the request base from `baseFrom(ctx)`.
- `auth.brandForHost` becomes `brandForTenant(ctx)`: the brand of the request's tenant, else
  the default HarborMaster brand. A claim email after an application in Provincetown is
  branded Provincetown; a password reset requested at the root is branded HarborMaster.
- Stripe Connect onboarding and Checkout return URLs use the request base.
- The webhooks (`/api/v1/webhooks/postmark`, `/stripe`, `/stripe-v2`) and the OpenID issuer
  are at the root and do not change.

**The page head.** `webui.Handler` runs after the resolver, so it sees the stripped path and
the tenant. `renderHead` takes the request base, not the origin: `og:url` becomes
`<base><stripped path>`, the preview image `<base>/og-image.png`, and the title table matches
the stripped path. `/provincetown/apply` previews as "Apply for a permit · Provincetown
Harbor". The town's `og-image.png` is served under the town base.

## 7. Data and the platform console

**Migration `drop_tenant_domains_and_handoff`:** first replaces the SECURITY DEFINER
function `identity_memberships(uuid)` (migration 0051) with a version that does not join
`tenant_domains` and returns `(tenant_id, slug, name, role)` without `host`. Postgres does
not track that dependency, so without this step the drop would succeed and
`GET /auth/memberships` would fail at runtime. Then it drops `tenant_domains` and
`auth_handoff_tokens`. The down migration recreates both tables empty, with their indexes and
grants, and restores the 0051 version of the function, so the down test passes.
`auth.Service.ListMemberships`, a hand-written pgx call, scans the new row shape. After the
migration, run `make schema` and commit `backend/internal/db/schema.sql`.

**Removed from the API contract and the generated code:** `POST /admin/tenants/{id}/domains`,
`DELETE /admin/tenants/{id}/domains/{domainId}`, `POST .../domains/{domainId}/primary`,
the `TenantDomain` and `AddDomainRequest` schemas, and the `domains` field on `TenantSummary`
and `TenantDetail`. `CreateTenantRequest` loses its hostname. `ListTenants` loses its join.

**The console.** The municipality page loses its "Domains" section. The create form loses
its hostname field. The municipality list and the detail page show the town's address,
`<platform host>/<slug>`, as a link that opens the town. The slug stays immutable.

**Seeds and the preview database.** `previewdb` and the local seed stop inserting
`tenant_domains` rows, and the demo slug becomes `provincetown` (section 3).

## 8. Deployment and local development

- `PLATFORM_HOST` keeps its meaning: the one host. `CANONICAL_HOST_ALIASES` is removed from
  the config, the Railway variables and the docs.
- Release steps, in the promotion pull request: deploy; confirm `/provincetown` and
  `/wellfleet` serve and `provincetown.<host>/` redirects to the platform host; remove the
  wildcard and per-town custom domains from the Railway web services; remove the wildcard
  DNS records. Postmark's webhook and the Stripe webhooks already point at the root.
- A PR preview needs no new variable: the server takes its platform host from
  `RAILWAY_PUBLIC_DOMAIN` in a preview (section 2). `PREVIEW_TENANT_SLUG` is removed from the
  docs and from the PR environment.
- Docs updated in the same change: `AGENTS.md` (the description of a tenant at the top,
  convention 4, the staging URL), `docs/architecture/conventions.md` (convention 4),
  `docs/architecture/overview.md` (the tenancy mechanics), `docs/architecture/auth.md` (the
  chooser and the handoff), `docs/architecture/deployment.md` (domains), 
  `docs/architecture/development.md` (local URLs), `docs/architecture/platform-console.md`
  (domains), `docs/architecture/maps.md` (the tile URLs), and the README.

## 9. Testing

- `tenancy/resolver_test.go`: a known slug sets the tenant and strips the segment, with and
  without a trailing path; a bare `/<slug>`; an unknown segment leaves platform context and
  the path; a reserved segment never hits the lookup; the cache serves a repeat within its
  duration and expires after it.
- `api/canonical_host_test.go`: every non-platform host redirects with the path and query;
  development hosts and `/api/v1/health` do not. `NewRouter` loses its aliases parameter, so
  `security_headers_test.go` and the other callers change.
- The end-to-end tests set `req.Host` directly today, in `server_test.go` and the tests
  built on it, and 12 `api` test files, 2 `db` test files and `previewdb` insert
  `tenant_domains` rows. The plan adds one helper that prefixes a request path with a
  town's slug, moves every test onto it, and removes the domain inserts. This is the
  largest mechanical task of the change; size it as its own step.
  `db/isolation_test.go` keeps proving that a tenant's rows never leak.
- `platform` tests: a reserved slug is refused; the create no longer needs a hostname.
- `previewdb/seed_integration_test.go`: the demo towns seed at `provincetown` and
  `gloucester`, no preview host; `cmd/server` takes the preview's platform host from
  `RAILWAY_PUBLIC_DOMAIN`.
- The test sign-in tests: the root picker lists a town's accounts when `next` names the town.
- A down test for the migration, including the restored `identity_memberships` function.
- `tenancy/reserved_test.go`: every route table and `App.tsx` first segment is reserved.
- Web: `tenant/base.test.ts` (slug from path, reserved words, root); an app test that mounts
  at `/provincetown/admin/harbor` and checks the API base, the brand color and the page; the
  "No such municipality" page; the chooser's links; the guard's `next` with the slug;
  `lib/appBase.test.ts` (two guards: no `window.location.origin` and no bare `/api/v1`
  literal outside the base helpers). The web tests keep running inside a town: jsdom's URL
  becomes `http://localhost/provincetown/`, the mock server's base follows the same base
  path, and an apex test gets the root context through a `slug={null}` prop on the tenant
  provider instead of a 404. The existing page tests pass with that harness change only.
- `scripts/check.sh` before the push, as always.

## Out of scope

- The landing by role (piece 2).
- The regional map, municipality boundaries, and routing into a town from the map (piece 3).
- The town-waters fence (piece 4).
- Moving the account pages (profile, vessels, insurance) to the root (piece 5).
- Preserving old subdomain deep links beyond the redirect to the platform host.
- Custom domains for a municipality.

## Suggested phases for the plan

One spec, one coupled change, built in phases on `staging`: (1) the path resolver, the
redirect rule and the request base, with the test helper; (2) the migration, the contract and
the console; (3) the web app's base path, tenant load and sign-in at the root; (4) the links
that leave the app; (5) previews, deployment and docs.
