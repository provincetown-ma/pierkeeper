# DRY consolidation + frontend test harness — design

**Date:** 2026-06-07
**Status:** Design (approved to write spec)
**Scope:** A reuse/consistency refactor (5 items from the architecture walkthrough) **plus** standing up
a frontend integration-test harness and adopting "all code is tested" as a workflow convention.

## 1. Summary

Two coupled efforts: (a) extract the duplicated pieces the walkthrough found into a real shared layer
(backend leaf packages + a `web/src/ui` + `web/src/lib`), migrate every applicable page onto them, and
replace hand-typed API shapes + `as never` casts with the generated contract types; (b) stand up a
**Vitest + React Testing Library + MSW** integration-test harness, add `pnpm --filter web test` to the
gate, and cover the refactored flows with integration tests. No backend behavior change (except the
leaf-package extraction); no API contract change.

## 2. Locked decisions (with the user)

1. **All 5 consolidation items**, migrating **all applicable pages** (not incremental).
2. **Geometry boundary:** keep geometry loose in the OpenAPI contract (Go stays clean — it treats
   geometry as opaque GeoJSON pass-through); add a **strict TS geometry type + a single `geo()` seam**
   on the client. Same client strictness as tightening the contract, without the Go `oneOf`-union cost.
3. **Frontend testing:** **integration tests** (render a page with real providers, MSW-mock the API,
   assert on accessible roles/text), NOT component unit tests. **Vitest + RTL + MSW + jsdom**. The
   `waitFor` pattern (wait for content → spinner gone → then interact/assert). `pnpm test` joins the gate.

## 3. Frontend test harness (Workstream 0 — do first)

New dev deps in the `web` workspace: `vitest`, `@testing-library/react`, `@testing-library/jest-dom`,
`@testing-library/user-event`, `jsdom`, `msw`.

- **`web/vitest.config.ts`** (or `test` block in `vite.config.ts`): `environment: "jsdom"`,
  `globals: true`, `setupFiles: ["src/test/setup.ts"]`, `css: false`. Reuse the Vite resolve so
  `@harbor/core` + path imports work.
- **`web/src/test/setup.ts`:** import `@testing-library/jest-dom/vitest`; start the MSW `server`
  (`beforeAll(() => server.listen({onUnhandledRequest:"error"}))`, `afterEach(() => { server.resetHandlers(); cleanup(); })`,
  `afterAll(() => server.close())`).
- **`web/src/test/server.ts`:** an MSW `setupServer(...defaultHandlers)`. **Default handlers** cover the
  calls every page makes at mount so a render doesn't explode: `GET /api/v1/tenant` (theme — return a
  tenant w/ a brand color), the AuthProvider identity call (`GET /api/v1/auth/me` or whatever it is —
  read `AuthProvider.tsx`), `GET /api/v1/auth/csrf`, `GET /api/v1/map`. A test overrides per-case via
  `server.use(http.get(...))`.
- **`web/src/test/renderWithProviders.tsx`:** the canonical render. Wraps the UI in the **real**
  `FlashProvider` → `TenantThemeProvider` → `AuthProvider` → `MemoryRouter` (matching `App.tsx`'s order),
  with a configurable `route` (initial entry) and an optional `path` + a `<Routes><Route path element/></Routes>`
  so `useParams` works for slug pages. Returns RTL's result + a `userEvent.setup()` instance. Keep it
  small and the single way tests render pages.
- **`package.json` scripts (web):** `"test": "vitest"`, `"test:run": "vitest run"`. The gate uses
  `vitest run`.
- **One smoke test** to prove the harness (e.g. render a trivial page, wait for its title/heading).

## 4. Backend leaf packages (#4)

- **`internal/slug`** — `Valid(s string) bool` (the `^[a-z0-9]+(?:-[a-z0-9]+)*$` regex) + `Slugify(name
  string) string` (the normalizer currently in `permits`). Unit test: Slugify edge cases (spaces,
  symbols→`-`, trim, empty→`"permit"`... — keep the empty→`permit` fallback IN permits' caller, or move
  it; decide in the plan), Valid accept/reject.
- **`internal/pgerr`** — `IsUniqueViolation(err error) bool` (the pg `23505` check). Unit test with a
  constructed `*pgconn.PgError`.
- Repoint `internal/permits/service.go` + `internal/platform/service.go` to import these; **delete both
  local copies** of `isUniqueViolation` and `slugRe`/`slugify`. `platform`'s `hostnameRe` stays local
  (DNS-specific, single use). Migration 0031's SQL backfill is historical — untouched.

## 5. Frontend shared layer (#1, #2, #3-geom, #5)

New `web/src/lib/` helpers + `web/src/ui/` components:

- **`lib/format.ts`** (#1): `money(cents)`, `dollarsToCents(s)`, `centsToDollars(n)`, the `PERIODS`
  tuple list + `periodLabel(p)`. One source; delete the 3–4 page copies (incl. the two divergent
  `periodLabel`s). **Unit-tested** (pure).
- **`lib/geojson.ts`** (#3 geometry): strict TS types `Point`, `Polygon`, `MultiPolygon`, `Geometry`
  (the union), and `geo<T>(x): … ` — the **single sanctioned seam** that casts a strict geometry to the
  loose contract type (`{[key:string]:unknown}`) at a request boundary, and a reader that narrows the
  loose response geometry to `Geometry`. All geometry `as never`/`as unknown as Geom` go through here.
  Small **unit test** (round-trips a Point/Polygon).
- **`lib/apiCall.ts`** (#5): a typed wrapper, e.g.
  `apiCall(fn, { flash, success?, errors?, onSuccess? })` that awaits `fn()` (an `api.X()` call),
  flashes `success` on 2xx (and runs `onSuccess(data)`), else flashes `errors[status] ?? "…"`, and
  returns `{ data, response }`. Kills the repeated `if (response.status===409) flash.error(...)` chains.
  Covered via page integration tests (+ a small focused test).
- **`ui/` primitives** (#2):
  - **`PageShell`** (`{title, subtitle?, backLink?: {to,label}, children}`) — the
    `min-h-screen bg-slate-50 p-6` → `max-w-2xl mx-auto` → back-link → brand `<h1>` → subtitle shell
    every admin/boater page repeats. Brand via `useBrand`.
  - **`TextField`** (`{label, error?, ...inputProps}`) — label + input + `<FieldError>`, error border via
    `formErrors.fieldBorder`. Supersedes `auth/ui.tsx`'s `Field`.
  - **`Button`** (`{variant: "primary"|"secondary", ...}`) — brand-aware primary / slate cancel.
    Supersedes `auth/ui.tsx`'s `PrimaryButton`.
  - **`Card`** — the `rounded-xl border bg-white` container.
  - **Consolidate auth:** `auth/ui.tsx`'s `Field`/`PrimaryButton` are removed in favor of the `ui`
    primitives (auth pages import the new ones). **`AuthShell`** (the centered layout) and **`Notice`**
    (inline persistent-state component, from the flash work) **stay**.
  - UI primitives are NOT unit-tested in isolation (per the philosophy); they're exercised through the
    page integration tests.

## 6. Type migration (#3)

Across all pages: **reads** — delete `data as PermitType[]` / `as X`; rely on openapi-fetch's response
inference (the local types like `Apply`'s match the generated `ApplyPermitType` exactly). **Simple
writes** — delete `as never`; the body already matches the generated `*Input` type (import
`components["schemas"][…]` from `@harbor/core` where a named alias clarifies). **Geometry** — route
through `geo()`. **Delete the divergent local `PermitType` redefs** (Apply / AdminPermitTypes / the
queue types) where the generated type is a clean fit; keep a *narrow local type* only where a page
genuinely needs a projection (document why). **tsc is the safety net** — dropping `as never` surfaces
any real body/contract mismatch a cast was hiding (the probe found the casts are laziness except at the
geometry boundary, so expect this to be clean).

## 7. Page migration (#2/#5) + extend field validation

Convert all ~8 admin/boater pages (`AdminPermitTypes`, `AdminUsers`, `Municipalities`, `Municipality`,
`MyApplications`, `AdminApplications`, `Apply`, `ApplicationWorkspace`; plus `AdminHarbor`'s non-map
chrome) to **`PageShell` + the `ui` primitives + `format` + `apiCall`**. Auth pages adopt the `ui`
primitives. **Extend `useFormErrors` field-level validation** to the high-value create forms — Apply's
apply form, Municipality create, AdminUsers create — so they show *where* the error is (red border +
message), matching the permit builder. Keep the §5 flash/inline carve-outs from the prior feature intact
(persistent states stay inline; transient → flash, now often via `apiCall`).

## 8. Integration tests to write (Workstream — the refactor's proof)

Using the harness, cover the flows the refactor touches (establish the pattern + guard against
regression). Each test: `renderWithProviders` at the page's route, MSW handlers for that page, `waitFor`
content, then interact + assert accessible text/roles:

- **AdminPermitTypes** (the richest): list renders from MSW; open the builder; **submit an invalid form →
  the bad fields show inline errors + a "Please fix the highlighted fields" flash**; fix + submit → MSW
  200 → **success flash**; a 409 on slug → **inline "already taken" on the slug field**. Exercises
  PageShell, TextField, Button, formErrors, apiCall, format, the breadcrumb.
- **Apply**: `/apply` lists active types (MSW); a non-mooring type's form submits → success flash; the
  new field validation flags a missing required field.
- **Municipalities create**: success → flash + list updates; **409 duplicate slug → error flash**.
- **AdminUsers create**: success + an error path (the new field validation / a 409).
- (Optional) a focused **flash** assertion is implicitly covered by the above (submit error → toast text
  appears; success → toast then disappears via `waitFor`).
- Pure-helper **unit tests**: `lib/format`, `lib/geojson`, backend `internal/slug`, `internal/pgerr`.

(Comprehensive tests for every existing page are out of scope NOW; the convention covers future changes —
this effort establishes the harness + pattern + the refactored flows.)

## 9. CLAUDE.md

Already drafted (uncommitted, lands on this branch): **#15 DRY** (shared `web/src/ui`/`web/src/lib`,
backend `internal/slug`/`internal/pgerr`, consume generated contract types, no `as never`), **#16
hashing**, **#17 all code tested** (Go tests; FE integration tests via Vitest+RTL+MSW, the `waitFor`
pattern, gate = `go test ./...` + `pnpm --filter web test` + `pnpm --filter web build`). Add a one-line
pointer to the shared layer (`web/src/ui`, `web/src/lib`, `web/src/test`) in the architecture map.

## 10. Testing & gate

- **Backend:** `go test ./...` (incl. the new `internal/slug`/`internal/pgerr` tests + the isolation
  gate) — must stay green; `make generate && git diff --exit-code` clean (no contract change).
- **Frontend:** `pnpm --filter web test` (vitest run — the new integration + helper tests) AND
  `pnpm --filter web build` (tsc strict — catches any real mismatch the dropped `as never` exposed).
- The migration is broad (~10 pages, no JS test runner *before* this); the harness + per-task spec/quality
  reviews + tsc are the net. Each page migration is a small, self-contained, reviewed, green task.

## 11. Out of scope / future

- Tightening the OpenAPI geometry schema (decided against — Go cost).
- Comprehensive retroactive tests for every existing page (the convention covers future work; this
  effort covers the harness + the refactored flows).
- E2E/browser tests (Playwright) — separate concern; integration tests are the chosen level.
- Component-level unit tests for the `ui` primitives (explicitly discouraged).

## 12. Definition of done

The duplication the walkthrough found is gone: backend `internal/slug`/`internal/pgerr` replace the two
copies; `web/src/lib/{format,geojson,apiCall}` + `web/src/ui/{PageShell,TextField,Button,Card}` are the
single source for those concerns and **every applicable page uses them**; hand-typed API shapes +
`as never` casts are replaced by the generated contract types (geometry via the `geo()` seam); the
high-value create forms have field-level validation. A **Vitest + RTL + MSW** harness exists with
`renderWithProviders` + MSW defaults, `pnpm --filter web test` is wired and green, integration tests
cover the refactored flows, and pure helpers are unit-tested. CLAUDE.md #15/#16/#17 are in place. The
full gate (`go test ./...` + `pnpm --filter web test` + `pnpm --filter web build` + clean `make generate`)
passes.
