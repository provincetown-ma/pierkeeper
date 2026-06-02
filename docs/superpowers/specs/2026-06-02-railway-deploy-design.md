# Harbor Master — Railway Production Deploy (Design)

**Date:** 2026-06-02
**Status:** Approved (design); implementation pending
**Builds on:** all prior deliverables (scaffold → applications).

Make Harbor Master deployable as a single Railway service that serves both the React
SPA and the Go API on PostGIS, with migrations run on release and RLS preserved, then
deploy it. Railway is already connected to `master` (auto-deploy on push; builds
currently fail because the image is backend-only and the DB lacks PostGIS).

---

## 0. Scope

**In scope**
- **One web service** serving the SPA + API on the same origin (so Host-based tenancy
  works for both). Multi-stage Docker: build `web` → embed `dist` into the Go binary →
  distroless image.
- **PostGIS database** on Railway; migrations run **on release** via a pre-deploy
  command using the superuser DSN; the server runs as the **non-superuser** `harbor_app`
  role (RLS preserved).
- Production config/secrets; `railway.json` for reproducible build + release.
- First visible deploy: map the Railway-provided hostname → the **Provincetown** demo
  tenant so the live URL shows a real harbor map.

**Out of scope (later)**
- Real per-municipality custom domains + DNS, CDN, Postmark sender-domain verification,
  autoscaling, the marketing page.

---

## 1. Single service serves SPA + API

- **Multi-stage `backend/Dockerfile`:**
  1. `node` stage: `pnpm install` + build `packages/core` and `web` → `web/dist`.
  2. `golang` stage: copy backend, copy `web/dist` into the embed path, `go build` both
     `cmd/server` and `cmd/migrate`.
  3. `distroless` final: the two static binaries; `ENTRYPOINT ["/server"]`.
- **SPA serving (Go):** `internal/webui` embeds assets via `go:embed`. **The embed
  directory is `internal/webui/public/` (NOT named `dist`)** — the repo's global
  `.gitignore` ignores any `dist/`, which would silently exclude a placeholder and
  break `go:embed` at compile time. A committed placeholder `public/index.html` keeps
  local `go build` working (dev still uses Vite); the Docker `golang` stage copies the
  real `web/dist/*` into `internal/webui/public/` before `go build`. The router keeps
  `/api/v1/*` as-is and registers the SPA handler as the chi **`NotFound`** handler (so
  the `/api/v1` subrouter always takes precedence): serve the embedded asset if it
  exists, else return `index.html` (client-route fallback). `/api/v1/health` is
  unaffected.
- Same-origin SPA → API means **no CORS needed in prod** for first-party calls;
  `ALLOWED_ORIGINS` is set to the public URL anyway.

## 2. Database: PostGIS

Provision the DB as the official **`postgis/postgis` image as a Railway service**
(Railway runs amd64). Chosen over Railway's managed Postgres because its
`POSTGRES_USER` is a true **superuser** — it both has `postgis` available
(`CREATE EXTENSION postgis` succeeds) and can `CREATE ROLE` (migration 0005). Two
connection strings:
- `DATABASE_URL` — the DB **superuser/owner** (migrations only).
- `APP_DATABASE_URL` — **`harbor_app`**, the non-superuser role created by migration
  0005. **The server connects only as `harbor_app`** — using the superuser would bypass
  RLS and break cross-tenant isolation (the #1 invariant).

**harbor_app password (security):** migration 0005 creates `harbor_app` with a fixed
**dev** password (`harbor_app_dev_pw`) — fine locally, unacceptable in prod. On release
the migrate step **rotates it from a secret**: if `HARBOR_APP_DB_PASSWORD` is set,
after migrating it runs `ALTER ROLE harbor_app PASSWORD :secret` (idempotent). The
production `APP_DATABASE_URL` uses that secret password; the dev literal never reaches
prod.

## 3. Migrations on release

`railway.json` sets a **pre-deploy command** that runs the migrate binary
(`/migrate`) with `DATABASE_URL`. Migrations are idempotent (golang-migrate version
table) and create `postgis`, the schema, and the `harbor_app` role + grants; the
migrate step also rotates `harbor_app`'s password from `HARBOR_APP_DB_PASSWORD` (§2).
The image therefore contains **both** `/server` and `/migrate` binaries. The server
process then starts with `APP_DATABASE_URL`. (If a pre-deploy hook proves awkward on
Railway, fall back to an entrypoint that runs migrate-then-serve; decided in the plan.)
`EXPOSE` is cosmetic — the server binds `PORT` (Railway-injected); no hardcoded 8080.

## 4. Config (Railway service variables)

`ENVIRONMENT=production` (Secure cookies + https links), `PORT` (Railway-provided; the
server already reads `PORT`), `DATABASE_URL`, `APP_DATABASE_URL`, `PLATFORM_HOST`
(the apex you'll use — must NOT equal the tenant host), `ALLOWED_ORIGINS` (public URL),
`POSTMARK_SERVER_TOKEN`, `EMAIL_FROM`. Behind Railway's TLS terminator the app sees
`http` internally but issues `Secure` cookies (driven by `ENVIRONMENT`), which the
browser accepts over the public `https` URL — correct.

## 5. First visible deploy (tenancy by Host)

Tenant is resolved from `Host`; a bare `*.up.railway.app` matches no tenant → platform
context (map 404). So after the first successful deploy, **seed a `tenant_domains` row
mapping the Railway hostname → Provincetown** (a one-time ops step via the migrate/seed
path or SQL), and set `PLATFORM_HOST` to a different apex. Result: the live URL shows
Provincetown's seeded harbor. Real custom domains are a follow-up.

## 6. Build + deploy flow (ops, via Railway CLI)

1. `railway link` to the **Harbor Master** project/service.
2. Provision the PostGIS DB service; capture its connection string.
3. Create the `harbor_app` role (migration 0005 does this during the release migrate,
   given the superuser has `CREATEROLE`; verified in the plan) and set
   `APP_DATABASE_URL` accordingly.
4. Set the service variables (§4).
5. Push `master` (or `railway up`) → build → pre-deploy migrate → server starts.
6. Seed the Railway-host→Provincetown `tenant_domains` row; open the URL → map renders.

## 7. Testing

- **Go unit/integration:** a router test that `GET /` and a known asset path return the
  embedded `index.html`/asset (200, HTML), and `GET /api/v1/health` still returns JSON
  — i.e. SPA fallback doesn't shadow the API.
- **Local image build:** `docker build` the multi-stage image succeeds and the container
  serves both the SPA and `/api/v1/health` against a local PostGIS (smoke).
- Existing suites stay green (no behavior change to API/tenancy).
- **Live verification:** after deploy, the Railway URL serves the Provincetown map;
  `/api/v1/health` is 200; a tenant `/api/v1/map` returns geometry; an admin can log in.

## 8. Risks / notes

- **RLS bypass:** the single most important guardrail — the running server must use
  `harbor_app`, never the superuser DSN. Called out in config + verified post-deploy
  (a quick check that an unscoped query is tenant-limited, or simply that the app role
  is non-superuser).
- **PostGIS availability:** vanilla Railway Postgres may lack PostGIS; use a
  PostGIS image/template. This is the current build/deploy failure's root cause along
  with the missing SPA.
- **`go:embed` needs files at compile time:** commit a placeholder
  `internal/webui/public/index.html` (NOT under a `dist/` dir — that's globally
  gitignored); the Docker `golang` stage copies the real `web/dist/*` into
  `internal/webui/public/` before `go build`.
- **Secrets:** `POSTMARK_SERVER_TOKEN` and DB URLs are set as Railway variables, never
  committed.
