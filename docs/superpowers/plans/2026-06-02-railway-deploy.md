# Railway Production Deploy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Harbor Master deploy as one Railway service that serves the React SPA + Go API on PostGIS, runs migrations on release as the superuser, and runs the server as the non-superuser `harbor_app` role — then deploy it and map the Railway URL to the Provincetown demo tenant.

**Architecture:** The Go server embeds the built SPA (`go:embed internal/webui/public`) and serves it as chi's `NotFound` handler (so `/api/v1/*` is never shadowed). A multi-stage Dockerfile builds `web` (node) → embeds `dist` → builds `cmd/server` + `cmd/migrate` → distroless. `railway.json` runs `/migrate` (superuser `DATABASE_URL`, also rotates `harbor_app`'s password from a secret) as a pre-deploy command; the server runs as `harbor_app`.

**Tech Stack:** Go · chi · go:embed · multi-stage Docker · distroless · Railway CLI · PostGIS image · React/Vite.

**Spec:** `docs/superpowers/specs/2026-06-02-railway-deploy-design.md`

**Conventions:** sqlc/RLS unchanged; **server connects only as `harbor_app`** (superuser bypasses RLS); update CLAUDE.md/README same change (#12); commit per task; backend tests use `HARBOR_TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable'`.

**Build context:** Railway builds from the repo root (the Dockerfile must reference `backend/` and `web/`/`packages/`/pnpm files from root). Docker daemon works locally for verification.

---

## File Structure
- `backend/internal/webui/embed.go` (new) — `//go:embed all:public`, `Handler()` with SPA fallback.
- `backend/internal/webui/public/index.html` (new, committed placeholder; real assets copied in Docker).
- `backend/internal/webui/webui_test.go` (new) — serves index/asset/fallback.
- `backend/internal/api/router.go` (modify) — register `r.NotFound(webui.Handler())`.
- `backend/cmd/migrate/main.go` (modify) — after migrating, rotate `harbor_app` password from `HARBOR_APP_DB_PASSWORD` if set.
- `backend/Dockerfile` (rewrite) — multi-stage node→go→distroless, both binaries, embed.
- `railway.json` (new, repo root) — Dockerfile build + pre-deploy migrate.
- `.dockerignore` (new, repo root) — keep the image context lean.
- `CLAUDE.md`, `README.md` (modify) — deploy docs.

---

## Phase A — Serve the SPA from Go

### Task A1: embed package + handler (TDD)

- [ ] **Step 1: committed placeholder** `backend/internal/webui/public/index.html`:
```html
<!doctype html><html><head><title>Harbor Master</title></head><body><div id="root"></div></body></html>
```
(Real Vite output replaces `public/` contents in the Docker build. Confirm it's trackable: `git check-ignore backend/internal/webui/public/index.html` prints nothing.)

- [ ] **Step 2: failing test** `backend/internal/webui/webui_test.go`:
```go
package webui_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/webui"
)

func TestServesIndexAndFallback(t *testing.T) {
	h := webui.Handler()
	// root serves index.html
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/", nil))
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), "id=\"root\"") {
		t.Fatalf("root: %d %q", rr.Code, rr.Body.String())
	}
	// unknown client route falls back to index.html (SPA)
	rr2 := httptest.NewRecorder()
	h.ServeHTTP(rr2, httptest.NewRequest("GET", "/admin/harbor", nil))
	if rr2.Code != 200 || !strings.Contains(rr2.Body.String(), "id=\"root\"") {
		t.Fatalf("fallback: %d", rr2.Code)
	}
}
```

- [ ] **Step 3: run → FAIL** (`webui` undefined).

- [ ] **Step 4: implement `embed.go`**
```go
// Package webui serves the embedded, pre-built SPA. In dev the SPA is served by Vite;
// in production these embedded assets are served by the Go server (same origin as the
// API, so Host-based tenancy works for both).
package webui

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed all:public
var assets embed.FS

// Handler serves embedded static assets, falling back to index.html for client-side
// routes. Register it as chi's NotFound handler so /api/v1 routes always win.
func Handler() http.Handler {
	sub, err := fs.Sub(assets, "public")
	if err != nil {
		panic(err)
	}
	index, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		panic(err)
	}
	fileServer := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if p != "/" {
			if f, err := sub.Open(p[1:]); err == nil {
				_ = f.Close()
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(index)
	})
}
```

- [ ] **Step 5: run → PASS.** `cd backend && go test ./internal/webui/ -v`

- [ ] **Step 6: wire router** — in `backend/internal/api/router.go`, import `webui` and add (after the `/api/v1` route block, still inside `NewRouter`, before `return r`): `r.NotFound(webui.Handler().ServeHTTP)`. (chi calls NotFound only when no route matches, so `/api/v1/*` and `/health` are untouched.)

- [ ] **Step 7:** `cd backend && go build ./... && HARBOR_TEST_DATABASE_URL=... go test ./internal/api/ -run TestTenantEndpointResolvesByHost -timeout 300s` (confirms /api still works with NotFound added). **Commit** `feat(web+api): embed + serve the SPA from the Go server (SPA fallback as chi NotFound)`

---

## Phase B — Migrate rotates the app-role password

### Task B1: password rotation in cmd/migrate

- [ ] **Step 1: modify `backend/cmd/migrate/main.go`** — after `db.RunMigrations(url)` succeeds, if `HARBOR_APP_DB_PASSWORD` is set, connect with the superuser `DATABASE_URL` and `ALTER ROLE harbor_app PASSWORD $1`:
```go
if pw := os.Getenv("HARBOR_APP_DB_PASSWORD"); pw != "" {
	conn, err := pgx.Connect(ctx, url)
	if err != nil { log.Fatalf("rotate connect: %v", err) }
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, "ALTER ROLE harbor_app PASSWORD $1", pw); err != nil {
		log.Fatalf("rotate harbor_app password: %v", err)
	}
	log.Println("rotated harbor_app password from HARBOR_APP_DB_PASSWORD")
}
```
(add imports: `context`, `github.com/jackc/pgx/v5`; use a `ctx := context.Background()`.)

- [ ] **Step 2: verify locally** — set a temp password and confirm `harbor_app` can connect with it:
```bash
cd backend
DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' HARBOR_APP_DB_PASSWORD='rotated123' go run ./cmd/migrate
psql 'postgres://harbor_app:rotated123@localhost:5544/harbor?sslmode=disable' -tAc "SELECT 'app-role connects with rotated pw'"
# reset for local dev convenience
psql 'postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable' -c "ALTER ROLE harbor_app PASSWORD 'harbor_app_dev_pw'"
```
Expected: the rotated-password connection succeeds.

- [ ] **Step 3: commit** `feat(migrate): rotate harbor_app password from HARBOR_APP_DB_PASSWORD on release`

---

## Phase C — Multi-stage Dockerfile + railway.json

### Task C1: Dockerfile

- [ ] **Step 1: rewrite `backend/Dockerfile`** (build context = repo root):
```dockerfile
# 1. Build the SPA
FROM node:22-alpine AS web
# Install pnpm via npm (NOT corepack — corepack's signature check is broken on some
# Node builds: "Cannot find matching keyid"). Pin to match the lockfile writer.
RUN npm install -g pnpm@11
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile
COPY openapi/ openapi/
COPY packages/ packages/
COPY web/ web/
RUN pnpm --filter @harbor/core build && pnpm --filter web build

# 2. Build the Go binaries with the SPA embedded (match go.mod's `go 1.25.0`)
FROM golang:1.25-alpine AS build
WORKDIR /src
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
# place the built SPA where go:embed expects it (overwrites the placeholder)
COPY --from=web /app/web/dist/ ./internal/webui/public/
RUN CGO_ENABLED=0 go build -o /out/server  ./cmd/server
RUN CGO_ENABLED=0 go build -o /out/migrate ./cmd/migrate

# 3. Minimal runtime with both binaries
FROM gcr.io/distroless/static-debian12
COPY --from=build /out/server  /server
COPY --from=build /out/migrate /migrate
ENTRYPOINT ["/server"]
```

- [ ] **Step 2: `.dockerignore` (repo root)**
```
**/node_modules
backend/internal/webui/public/assets
docs
.git
web/dist
```
(We copy `web/dist` from the `web` stage, not the host, so ignoring the host copy keeps context lean; the placeholder `public/index.html` stays in context via `backend/`.)

- [ ] **Step 3: `railway.json` (repo root)**
```json
{
  "$schema": "https://railway.app/railway.schema.json",
  "build": { "builder": "DOCKERFILE", "dockerfilePath": "backend/Dockerfile" },
  "deploy": {
    "preDeployCommand": "/migrate",
    "startCommand": "/server",
    "restartPolicyType": "ON_FAILURE"
  }
}
```

- [ ] **Step 4: build the image locally (the real gate for this phase)**
```bash
cd /Users/arelenglish/Developer/harbor_master
docker build -f backend/Dockerfile -t harbor-master:local . 2>&1 | tail -20
```
Expected: build succeeds; the `web` stage produces `dist`, the `build` stage embeds it. If the embed step can't find files, the SPA build/copy path is wrong — fix before continuing.

- [ ] **Step 5: commit** `feat(deploy): multi-stage Dockerfile (SPA+API) + railway.json (pre-deploy migrate)`

### Task C2: local container smoke

- [ ] **Step 1:** run the image against the local PostGIS, migrate + serve, curl the SPA and the API:
```bash
cd /Users/arelenglish/Developer/harbor_master
# migrate via the image (host DB on 5544; from a container use host.docker.internal)
docker run --rm -e DATABASE_URL='postgres://postgres:postgres@host.docker.internal:5544/harbor?sslmode=disable' --entrypoint /migrate harbor-master:local
docker run -d --name hm -p 8090:8090 \
  -e PORT=8090 -e ENVIRONMENT=production \
  -e APP_DATABASE_URL='postgres://harbor_app:harbor_app_dev_pw@host.docker.internal:5544/harbor?sslmode=disable' \
  -e PLATFORM_HOST=harbor.app -e ALLOWED_ORIGINS='https://example.com' \
  harbor-master:local
sleep 2
echo "health: $(curl -s 127.0.0.1:8090/api/v1/health)"
echo "spa: $(curl -s 127.0.0.1:8090/ | grep -o 'id=\"root\"' | head -1)"
echo "map (provincetown host): $(curl -s -H 'Host: provincetown.localhost' 127.0.0.1:8090/api/v1/map | head -c 60)"
docker rm -f hm
```
Expected: health JSON, SPA `id="root"`, map JSON for the seeded tenant. (If `host.docker.internal` doesn't resolve on this Docker, use the host IP or skip — the Railway DB will be reachable by its internal URL.)

- [ ] **Step 2: commit** (if any tweaks) `chore(deploy): verified local container serves SPA + API`

---

## Phase D — Railway provisioning + deploy (CLI)

> Ops, not TDD. Run as the authenticated user (`railway whoami` = Arel English). Pause for any interactive prompt. **Never** put secrets in the repo.

- [ ] **Step 1: link** the repo dir to the project: `railway link` → select **Harbor Master** (and the app service). Confirm `railway status`.
- [ ] **Step 2: PostGIS database service** — add a database service from the **`postgis/postgis`** image (e.g. `railway add` / dashboard "New → Database → from image `postgis/postgis:16-3.4`", or `railway add --image postgis/postgis:16-3.4`). Capture its connection variables (`PG*`/`DATABASE_URL`). The image's `POSTGRES_USER` is a superuser (PostGIS + CREATEROLE available).
- [ ] **Step 3: app service variables** (`railway variables --set ...` on the app service):
  - `ENVIRONMENT=production`
  - `DATABASE_URL` = the PostGIS service's superuser URL (reference the DB service var)
  - `HARBOR_APP_DB_PASSWORD` = a strong generated secret
  - `APP_DATABASE_URL` = `postgres://harbor_app:<HARBOR_APP_DB_PASSWORD>@<db-host>:<port>/<db>?sslmode=disable` (same host/db as DATABASE_URL, user `harbor_app`, the rotated password)
  - `PLATFORM_HOST=harbor.app` (apex placeholder — must differ from the Railway host)
  - `ALLOWED_ORIGINS` = the public Railway URL (set after step 5 if not known yet)
  - `EMAIL_FROM=no-reply@harbor.app` (leave `POSTMARK_SERVER_TOKEN` unset → dev LogMailer; real email is a later step)
- [ ] **Step 4: deploy** — `git push origin master` (auto-deploys) or `railway up`. Watch the build + pre-deploy migrate logs (`railway logs`). Expect: image builds, `/migrate` runs (creates postgis, schema, harbor_app, rotates its password), server starts.
- [ ] **Step 5: get the public domain** — `railway domain` (generate one if needed). Set `ALLOWED_ORIGINS` to it if not already.
- [ ] **Step 6: seed the demo tenant → Railway host** — the deploy ran the seed? No: `make seed` is local-only. Seed via SQL against the prod DB (superuser), mapping the Railway hostname to Provincetown, and create the demo geometry. Easiest: run the repo's `backend/seed/seed.sql` against the prod `DATABASE_URL`, then add a `tenant_domains` row for the Railway host:
```bash
psql "$PROD_DATABASE_URL" -f backend/seed/seed.sql
psql "$PROD_DATABASE_URL" -c "INSERT INTO tenant_domains (tenant_id,hostname,is_primary) SELECT id,'<railway-host>',false FROM tenants WHERE slug='ptown' ON CONFLICT (hostname) DO NOTHING;"
```
- [ ] **Step 7: verify live** — open the Railway URL: the Provincetown harbor map renders. `curl https://<host>/api/v1/health` → 200. Confirm the app role is non-superuser in prod: `psql "$PROD_DATABASE_URL" -tAc "SELECT rolsuper FROM pg_roles WHERE rolname='harbor_app'"` → `f`. Bootstrap a super-admin via SQL if you want to log in.

---

## Phase E — Docs + final gate

### Task E1: docs
- [ ] CLAUDE.md: add a "Deployment (Railway)" section — single service serves SPA+API, multi-stage Docker, `railway.json` pre-deploy migrate, PostGIS image, `harbor_app` (non-superuser) + password rotation, the env vars, Host→tenant mapping for the Railway URL. README: a short "Deploying" note. **Commit** `docs: Railway deployment (CLAUDE.md, README)`.

### Task E2: gate
- [ ] **Step 1:** `cd backend && go vet ./... && HARBOR_TEST_DATABASE_URL=... go test ./... -timeout 300s` → PASS.
- [ ] **Step 2:** `pnpm --filter @harbor/core build && pnpm --filter web build` → clean; `docker build -f backend/Dockerfile -t harbor-master:local .` → succeeds.
- [ ] **Step 3:** the live Railway URL serves the Provincetown map + `/api/v1/health` 200; `harbor_app` is non-superuser in prod.
- [ ] **Step 4: finish** — invoke **superpowers:finishing-a-development-branch**.

---

## Done =
- One Railway service serves the SPA + API on PostGIS; pushing `master` builds, runs migrations on release, and starts the server as `harbor_app` (RLS preserved, non-superuser confirmed).
- The public URL shows the Provincetown harbor map; `/api/v1/health` is green.
- CLAUDE.md/README document the deploy; all suites + the image build pass.
