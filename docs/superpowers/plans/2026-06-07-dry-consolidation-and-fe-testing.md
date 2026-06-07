# DRY consolidation + frontend test harness — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Extract the duplicated code into a shared layer (backend `internal/slug`/`internal/pgerr`; frontend `web/src/ui` + `web/src/lib`), migrate every applicable page onto it, replace hand-typed API shapes + `as never` casts with the generated contract types, and stand up a Vitest+RTL+MSW frontend integration-test harness (with `pnpm --filter web test` in the gate).

**Architecture:** Build the shared primitives + the test harness first (each compiles, unused), then migrate pages one small group at a time — each page task adopts the primitives AND ships an integration test. No backend behavior change except the leaf-package extraction; no API contract change.

**Tech Stack:** Go (sqlc/pgx); React+Vite+TS+Tailwind, `@harbor/core` (openapi-fetch typed client); Vitest + React Testing Library + MSW + jsdom.

**Spec:** `docs/superpowers/specs/2026-06-07-dry-consolidation-and-fe-testing-design.md`

---

## Conventions (every task)
- **Backend:** `cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s`. `gofmt -w` touched files.
- **Frontend:** `pnpm --filter web test` (vitest run) AND `pnpm --filter web build` (tsc strict) — BOTH must pass. No backend/contract change, so `export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code` stays clean (do NOT touch `openapi/openapi.yaml` or generated files).
- Commit after each task; trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. **Branch setup (controller, before Task 0):** the CLAUDE.md conventions #15/#16/#17 are already drafted but **uncommitted** in the working tree — when creating `dry-fe-testing` off master, **commit CLAUDE.md FIRST** so the tree is clean (else every task's `git diff --exit-code` fails on the dirty CLAUDE.md). D1 then only appends the one-line shared-layer pointer.
- **The three `as never` cast categories** (spec §6): (1) lazy body casts → drop; (2) geometry at a request boundary → `geo()` seam; (3) **dynamic path/verb templates** (`api.POST(\`/x/{id}/${verb}\` as never)`) → NOT droppable; refactor to a typed dispatch where clean, else keep a *commented* cast. Reads → drop the cast, trust openapi-fetch inference, but keep a **narrow local `Draft` type** for editor state (don't force the generated type into mutable form state).
- **Carve-outs (do NOT regress):** the flash/inline split from the prior feature (persistent states inline, transient → flash); the full-bleed map pages (`Harbor`, `AdminHarbor` map) keep their layout (no `PageShell`).

## File map
| File | Responsibility |
|---|---|
| `web/vitest.config.ts`, `web/src/test/{setup,server,renderWithProviders}.ts(x)` | the harness |
| `backend/internal/slug/`, `backend/internal/pgerr/` (new) | `Valid`/`Slugify`, `IsUniqueViolation` |
| `web/src/lib/{format,geojson,apiCall}.ts` (new) | money/period, strict geometry + `geo()`, flash-on-error wrapper |
| `web/src/ui/{PageShell,TextField,Button,Card}.tsx` (new) | shared primitives |
| `web/src/auth/ui.tsx` | drop `Field`/`PrimaryButton` (keep `AuthShell`/`Notice`/`useBrand`) |
| `web/src/pages/*.tsx`, `web/src/map/ApplyPanel.tsx` | migrate to the shared layer + tests |
| `CLAUDE.md` | shared-layer pointer (conventions #15-17 already drafted) |

---

## Phase 0 — frontend test harness

### Task 0: Vitest + RTL + MSW harness

**Files:** `web/package.json`, `web/vitest.config.ts` (new), `web/src/test/setup.ts` (new), `web/src/test/server.ts` (new), `web/src/test/renderWithProviders.tsx` (new), `web/src/test/smoke.test.tsx` (new).

- [ ] **Step 1 — deps + tsconfig types.** In the web workspace: `pnpm --filter web add -D vitest @testing-library/react @testing-library/jest-dom @testing-library/user-event jsdom msw`. Add scripts to `web/package.json`: `"test": "vitest"`, `"test:run": "vitest run"`. **Add `"types": ["vitest/globals", "@testing-library/jest-dom"]` to `web/tsconfig.json`'s `compilerOptions`** — the build is `tsc -b && vite build` and test files live under `src/`, so without this `tsc -b` errors on `describe`/`expect`/`toBeInTheDocument`. (Tidy: add `vitest.config.ts` to `tsconfig.node.json`'s `include`.)
- [ ] **Step 2 — `web/vitest.config.ts`:** `environment: "jsdom"`, `globals: true`, `setupFiles: ["src/test/setup.ts"]`, `css: false`. **MUST register the React plugin** — a standalone vitest config does NOT inherit `vite.config.ts`'s plugins, so JSX won't transform without it: `import react from "@vitejs/plugin-react"; export default defineConfig({ plugins: [react()], test: {…} })` (or `mergeConfig` against the Vite config). (`@harbor/core` resolves via the pnpm symlink — no alias needed.)
- [ ] **Step 3 — `web/src/test/server.ts`:** an MSW `setupServer`. **Default handlers = the two mount-time calls + csrf:** `GET /api/v1/tenant` (read `tenant/TenantThemeProvider.tsx:25` for the exact shape — return `{ slug, name, theme:{ primaryColor } }` or whatever it expects), `GET /api/v1/auth/me` (read `auth/AuthProvider.tsx:49` — return a logged-out or admin identity; expose a way to vary it), and `GET /api/v1/auth/csrf` (lazy, but needed for POST tests under strict mode — return a token). Export the `server` + a helper to flip `/tenant` to a **no-tenant (apex)** response. Do NOT default `/map`.
- [ ] **Step 4 — `web/src/test/setup.ts`:** `import "@testing-library/jest-dom/vitest";` + MSW lifecycle: `beforeAll(() => server.listen({ onUnhandledRequest: "error" }))`, `afterEach(() => { server.resetHandlers(); cleanup(); })`, `afterAll(() => server.close())` (import `cleanup` from `@testing-library/react`).
- [ ] **Step 5 — `web/src/test/renderWithProviders.tsx`:** `renderWithProviders(ui, opts?: { route?: string; path?: string; apex?: boolean })`. Wrap `ui` in `FlashProvider` → `TenantThemeProvider` → `AuthProvider` → `<MemoryRouter initialEntries={[opts.route ?? "/"]}>` → (if `opts.path`) `<Routes><Route path={opts.path} element={ui}/></Routes>` else `ui`. (App nests providers in this order; prod's router is outermost in `main.tsx` but the three providers don't use router hooks, so MemoryRouter-inside is equivalent — add a comment saying so.) `apex` drives the `/tenant` default to no-tenant. Return `{ ...render(...), user: userEvent.setup() }`.
- [ ] **Step 6 (TDD) — smoke test** `web/src/test/smoke.test.tsx`: render a tiny element (or a simple existing page like `Login`) via `renderWithProviders`, `await screen.findBy…` its heading. Prove the harness + MSW defaults work. Run `pnpm --filter web test` → PASS.
- [ ] **Step 7** — `pnpm --filter web build` still passes (the test files are excluded from the app build or compile cleanly). Commit: `test(web): Vitest + RTL + MSW harness (renderWithProviders + MSW server)`.

## Phase A — backend leaf packages

### Task A1: `internal/slug` + `internal/pgerr`

**Files:** `backend/internal/slug/slug.go` + `slug_test.go` (new), `backend/internal/pgerr/pgerr.go` + `pgerr_test.go` (new), `backend/internal/permits/service.go`, `backend/internal/platform/service.go`.

- [ ] **Step 1 — `internal/slug`:** `package slug`; `Valid(s string) bool` (the regex `^[a-z0-9]+(?:-[a-z0-9]+)*$`, compiled once at package scope) + `Slugify(name string) string` (move the body from `permits/service.go:39-47`, **including the empty→`"permit"` fallback** — permits is the only caller, so it's safe to move). Unit test: `Slugify("Kayak Racks!")=="kayak-racks"`, leading/trailing/repeat separators, all-symbols→`"permit"`; `Valid` accept/reject cases.
- [ ] **Step 2 — `internal/pgerr`:** `package pgerr`; `IsUniqueViolation(err error) bool` (`errors.As(&*pgconn.PgError)` + `Code=="23505"`, moved verbatim). Unit test: build a `*pgconn.PgError{Code:"23505"}` → true; a plain error → false.
- [ ] **Step 3 — repoint `permits`:** delete the local `slugRe`, `slugify`, `isUniqueViolation` (`service.go:34,39-47,49-52`); import `internal/slug` + `internal/pgerr`; replace `slugRe.MatchString(x)` → `slug.Valid(x)`, `slugify(x)` → `slug.Slugify(x)`, `isUniqueViolation(e)` → `pgerr.IsUniqueViolation(e)`.
- [ ] **Step 4 — repoint `platform`:** delete the local `slugRe` (`service.go:33`) + `isUniqueViolation` (`:280-282`); use `slug.Valid`/`pgerr.IsUniqueViolation`. **Keep `hostnameRe`** (DNS-specific, single use).
- [ ] **Step 5 — gate.** `grep -rn "func isUniqueViolation\|slugRe " backend/internal/{permits,platform}` → empty. Full backend suite green. `gofmt -w`. Commit: `refactor(backend): extract internal/slug + internal/pgerr (remove duplicate copies)`.

## Phase B — frontend shared layer

### Task B1: `lib/format` + `lib/geojson` + `lib/apiCall`

**Files:** `web/src/lib/format.ts` (new) + `format.test.ts`, `web/src/lib/geojson.ts` (new) + `geojson.test.ts`, `web/src/lib/apiCall.ts` (new).

- [ ] **Step 1 — `lib/format.ts`:** `money(cents:number)` (`$${(cents/100).toFixed(2)}`), `dollarsToCents(s:string)` (`Math.round(Number(s)*100)`), `centsToDollars(n:number)` (`(n/100).toString()`), the `PERIODS: [string,string][]` tuple list (from `AdminPermitTypes.tsx`'s `PERIODS`) + `periodLabel(p:string)` (find in PERIODS, fallback `p`). Unit test (`format.test.ts`): money rounding, dollars↔cents, periodLabel hit/miss.
- [ ] **Step 2 — `lib/geojson.ts`:** strict types `Point = {type:"Point";coordinates:[number,number]}`, `Polygon`, `MultiPolygon`, `Geometry = Point|Polygon|MultiPolygon`; `geo(g: Geometry): {[k:string]:unknown}` (returns `g as unknown as {[k:string]:unknown}` — the single sanctioned request-boundary geometry cast). **Scope:** request bodies with strict source-typed geometry only (ApplyPanel/ApplicationWorkspace). Unit test: a Point/Polygon literal passes through `geo()` structurally unchanged.
- [ ] **Step 3 — `lib/apiCall.ts`:** `apiCall<T>(fn: () => Promise<{ data?: T; error?: unknown; response: Response }>, opts: { flash: ReturnType<typeof useFlash>; success?: string; errors?: Record<number,string>; onSuccess?: (data?: T) => void; onError?: (status:number, data?:unknown) => boolean }): Promise<{ data?: T; response: Response }>`. Logic: await `fn()`; if `response.ok` → `flash.success(opts.success)` (if set) + `onSuccess?.(data)`; else → if `onError?.(status,data)` returns true, **suppress the flash** (for status→field-error cases), else `flash.error(opts.errors?.[status] ?? "Something went wrong.")`. Return `{data, response}`. (No test file — covered by page integration tests; keep it tiny + obviously correct.)
- [ ] **Step 4** — `pnpm --filter web test` + `pnpm --filter web build` pass. Commit: `feat(web): lib/format + lib/geojson + lib/apiCall shared helpers`.

### Task B2: `ui/` primitives + auth-page consolidation

**Files:** `web/src/ui/{PageShell,TextField,Button,Card}.tsx` (new), `web/src/auth/ui.tsx`, `web/src/pages/{Login,Register,SetPassword,RequestReset}.tsx`.

- [ ] **Step 1 — `ui/PageShell.tsx`:** `{ title, subtitle?, backLink?: {to,label}, children }`. Render `<main className="min-h-screen bg-slate-50 p-6"><div className="max-w-2xl mx-auto">{backLink && <Link…>← {label}</Link>}<h1 className="text-2xl font-bold mt-2 mb-1" style={{color: useBrand()}}>{title}</h1>{subtitle && <p className="text-sm text-slate-500 mb-6">{subtitle}</p>}{children}</div></main>`.
- [ ] **Step 2 — `ui/TextField.tsx`:** `{ label, error?, ...inputProps }` → label + input (`w-full rounded-lg border px-3 py-2 ${fieldBorder(error)}` from `lib/formErrors`) + `<FieldError msg={error}/>`. **Supersedes `auth/ui.tsx`'s `Field`** (carry over its focus ring class).
- [ ] **Step 3 — `ui/Button.tsx`:** `{ variant?: "primary"|"secondary", ...buttonProps }` → primary = `rounded-lg px-4 py-2 text-white font-medium` + `style={{background: useBrand()}}`; secondary = `rounded-lg border px-4 py-2 text-slate-500`. **Supersedes `PrimaryButton`.** `ui/Card.tsx`: `{ className?, children }` → `rounded-xl border bg-white` (+ merge className).
- [ ] **Step 4 — consolidate auth.** Remove `Field` + `PrimaryButton` from `auth/ui.tsx` (KEEP `AuthShell`, `Notice`, `useBrand`). Update the 4 auth pages (`Login`/`Register`/`SetPassword`/`RequestReset`) to import `TextField`/`Button` from `ui/` instead. (These are the only importers of `Field`/`PrimaryButton`.)
- [ ] **Step 5** — `pnpm --filter web test` + `build` pass (auth pages still render — add/keep a Login render test from Task 0's smoke if useful). Commit: `feat(web): ui primitives (PageShell/TextField/Button/Card) + auth consolidation`.

## Phase C — page migrations (each adopts the shared layer + ships an integration test)

> Per task: replace the page's header with `<PageShell>`; swap repeated input/label/button/card markup for `ui` primitives; use `lib/format` for money/period; route action handlers through `apiCall` (with `onError` where a status maps to an inline field error); drop **category-1** casts + **read** casts (keep narrow `Draft` types); handle **category-3** dynamic-verb casts (typed dispatch or commented cast); use `geo()` for **category-2** geometry bodies. Keep the flash/inline carve-outs. **Write the integration test.** Run `pnpm --filter web test` + `build`.

### Task C1: AdminPermitTypes (flagship) + integration test

**Files:** `web/src/pages/AdminPermitTypes.tsx`, `web/src/pages/AdminPermitTypes.test.tsx` (new).
- [ ] **Step 1 — migrate:** `PageShell` (title "Permit types", backLink to map) wrapping the list+editor; `ui` `TextField`/`Button`/`Card` for the form; `format` for `money`/`periodLabel`/dollars↔cents; the save handler via `apiCall` with `onError(status){ if(status===409){ fe.setFieldError("slug","That link is already taken — pick another."); /*scroll #pt-slug*/ return true } return false }` (keeps the inline slug error, flashes other errors). Drop the body `as never` (category-1 — it matches `PermitTypeInput`). **Keep the narrow local `Draft` type** (mutable editor state); drop only the *response* `as PermitType[]` read cast where clean. Keep the breadcrumb, the field-validation, and `usePageTitle`.
- [ ] **Step 2 — integration test** (`AdminPermitTypes.test.tsx`): MSW `GET /admin/permit-types` → 2 types; render via `renderWithProviders({route:"/admin/permit-types", path:"/admin/permit-types"})`; `await screen.findByText(<a type name>)` (list content, not a spinner). Click "New permit type". **Drive a CUSTOM-validated error, not native-required-empty** — jsdom's native `required` validation can block the submit event so `save()` never runs, and the asserted strings never appear. So: **fill the native-`required` fields** (`#pt-name`, `#pt-glCode`, `#pt-priceDollars`) with valid values, then trigger a custom validation failure the handler owns (e.g. add a custom field of type `select` with no options → expect `findByText("Add at least one option.")`, OR an invalid slug → `findByText("Use lowercase letters, numbers, and hyphens.")`) AND the summary flash `"Please fix the highlighted fields."`. (Alternatively use `fireEvent.submit(form)` to bypass native validation and assert the required-field path — but the custom-field route is cleaner.) Then fix it; MSW `POST /admin/permit-types` → 200; submit → assert `findByText("Permit type saved.")`. Add a case: MSW `POST` → 409 → assert the inline "already taken" slug error (`fe.errors.slug`, NOT a flash). Pin the asserted strings to the ACTUAL messages in `AdminPermitTypes.tsx` ("Add at least one option." / "Please fix the highlighted fields." / "Permit type saved." / "That link is already taken — pick another.").
- [ ] **Step 3** — tests + build green. Commit: `refactor(web): AdminPermitTypes onto shared layer + integration test`.

### Task C2: Apply + ApplyPanel + integration test

**Files:** `web/src/pages/Apply.tsx`, `web/src/map/ApplyPanel.tsx`, `web/src/pages/Apply.test.tsx` (new).
- [ ] **Step 1 — migrate:** `Apply` → `PageShell`; `ui` primitives + `format`; the apply submit via `apiCall`; **extend `useFormErrors`** to the apply form (flag a missing required custom field with an inline error + summary flash). Drop Apply's local `PermitType` alias (clean fit per spec §6) — trust inference / a `components["schemas"]["ApplyPermitType"]` alias. **`ApplyPanel` cast is BOTH category-1 + category-2:** the `as never` at `ApplyPanel.tsx:56` wraps a `body: Record<string,unknown>` (lazy body) with a nested `point` geometry. To drop it, **type the whole body to the generated apply-request input** (category-1) AND wrap the nested `point` with `geo()` (category-2) — not geometry-only. Keep the `reasons`/unavailable-mooring inline carve-outs.
- [ ] **Step 2 — integration test** (`Apply.test.tsx`): MSW `GET /apply/permit-types` → an active non-mooring type with one required field; render `/apply`; `await findByText(type name)` (Apply has a real `loading` spinner — wait for content); open the form; submit without the required field → assert its inline error; fill + MSW `POST /applications` 200 → assert success flash. (Mooring type → map handoff is out of test scope.)
- [ ] **Step 3** — green. Commit: `refactor(web): Apply + ApplyPanel onto shared layer + field validation + test`.

### Task C3: Municipalities + Municipality (apex) + integration test

**Files:** `web/src/pages/Municipalities.tsx`, `web/src/pages/Municipality.tsx`, `web/src/pages/Municipalities.test.tsx` (new).
- [ ] **Step 1 — migrate both:** `PageShell` + `ui` + `format`; create/save handlers via `apiCall`; **extend field-validation** to the Municipalities create form (and Municipality branding/domain forms as cleanly fits). Keep Municipality's terminal not-found inline state (the `notFound` split from the prior feature). These are **apex** pages (`useTenant()===null`).
- [ ] **Step 2 — integration test** (`Municipalities.test.tsx`): render with `renderWithProviders({route:"/admin/municipalities", path:"/admin/municipalities", apex:true})`; MSW `GET /admin/tenants` → a list; `await findByText(<municipality name>)`; create form: MSW `POST /admin/tenants` → 200 → assert success flash + the new row; then a 409 case → assert the duplicate error flash. (Use the `apex` option so `useTenant()` is null.)
- [ ] **Step 3** — green. Commit: `refactor(web): Municipalities + Municipality onto shared layer + test`.

### Task C4: AdminUsers + MyApplications + AdminApplications + integration test

**Files:** `web/src/pages/{AdminUsers,MyApplications,AdminApplications}.tsx`, `web/src/pages/AdminUsers.test.tsx` (new).
- [ ] **Step 1 — migrate:** `PageShell` + `ui` + `format`; handlers via `apiCall`; **extend field-validation** to the AdminUsers create form. Handle the **category-3 dynamic-verb casts** in `MyApplications` (`:95` `api.POST(\`/applications/{id}/${verb}\` as never)`) and `AdminApplications` (`:139` `/admin/applications/{id}/${verb}`): refactor to a small typed dispatch (a `verb → typed api.POST(...)` map/switch) where clean, else keep a **commented** cast. **AdminApplications carve-out:** its `InlineGrant`/`ChargeRow` control-adjacent errors stay inline (do NOT flash — from the prior feature).
- [ ] **Step 2 — integration test** (`AdminUsers.test.tsx`): render `/admin/users`; create-admin form: MSW `POST /admin/users` → 200 → success flash; a 409 (email exists) → error flash or inline field error per the migrated handler.
- [ ] **Step 3** — green. Commit: `refactor(web): AdminUsers + MyApplications + AdminApplications onto shared layer + test`.

### Task C5: ApplicationWorkspace + AdminHarbor non-map chrome

**Files:** `web/src/pages/ApplicationWorkspace.tsx`, `web/src/pages/AdminHarbor.tsx`.
- [ ] **Step 1 — ApplicationWorkspace:** `ui` primitives + `format` in the side panel; the propose/grant/validate bodies' geometry via `geo()` (category-2); the dynamic-verb action (`:106`) handled (category-3); keep the `validity.reasons` inline carve-out. (It's a map page — no `PageShell`; keep its layout.)
- [ ] **Step 2 — AdminHarbor non-map chrome ONLY:** swap the side-panel forms/buttons for `ui` primitives + `apiCall` + `format`; keep the map, the `hint` instructions (inline), and the TerraDraw/map-draw geometry casts **as-is** (out of scope — NOT `geo()`). Do NOT touch the drawing logic.
- [ ] **Step 3** — `pnpm --filter web test` + `build` green (no new test required here — these are map pages; the shared-layer adoption is covered structurally + by tsc). Commit: `refactor(web): ApplicationWorkspace + AdminHarbor chrome onto shared layer`.

## Phase D — docs + ship

### Task D1: CLAUDE.md + full gate (controller ships)

- [ ] **Step 1 — CLAUDE.md:** the conventions #15 (DRY) / #16 (hashing) / #17 (testing) are already drafted (committed early on the branch). Add a one-line **shared-layer pointer** to the architecture map: `web/src/ui` (primitives), `web/src/lib` (format/geojson/apiCall/slugify/formErrors), `web/src/test` (Vitest+RTL+MSW harness), `internal/slug`/`internal/pgerr`.
- [ ] **Step 2 — full gate:**
  ```
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s
  cd .. && pnpm --filter web test && pnpm --filter web build
  export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code
  ```
  Also `grep -rn "from \"../auth/ui\"" web/src/pages | grep -i "Field\|PrimaryButton"` → none (auth consolidated). `grep -rn "as never" web/src` → only the category-3 commented casts + TerraDraw/map-draw casts remain (no lazy/geometry-body casts).
- [ ] **Step 3** — controller runs superpowers:finishing-a-development-branch: merge `dry-fe-testing` → master, push (pure SPA + backend rebuild, no migration), verify live on `harbormaster.boats` (health 200 + new bundle), and confirm the gate ran (`pnpm test` green) pre-merge.

## Definition of done (spec §12)
Backend `internal/slug`/`internal/pgerr` replace the two copies; `web/src/lib/{format,geojson,apiCall}` + `web/src/ui/{PageShell,TextField,Button,Card}` are the single source and every applicable page uses them (map pages excepted); lazy + read `as never` casts are gone (category-3/TerraDraw casts remain, commented); the high-value create forms have field-level validation; a Vitest+RTL+MSW harness exists with `renderWithProviders` + MSW defaults, `pnpm --filter web test` is green and covers the refactored flows, pure helpers are unit-tested. CLAUDE.md #15-17 + the shared-layer pointer are in place. Full gate (`go test` + `pnpm test` + `pnpm build` + clean `make generate`) passes.
