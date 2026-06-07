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
- **`web/src/test/server.ts`:** an MSW `setupServer(...defaultHandlers)`. **The genuine mount-time calls
  are exactly two:** `GET /api/v1/tenant` (`TenantThemeProvider.tsx:25` — return a tenant w/ a brand
  color; the provider returns `null` until this resolves, so tests must `waitFor`) and `GET /api/v1/auth/me`
  (`AuthProvider.tsx:49` — the identity call). Also default-register `GET /api/v1/auth/csrf` — it's
  **lazy** (fired only inside the unsafe-method middleware, `csrf.ts`), so it's not a mount call, but
  any test that submits a form needs it under `onUnhandledRequest:"error"`. Do NOT default `/map` (only
  `Harbor`/`AdminHarbor` hit it — add it in those suites only, which aren't in §8). A test overrides
  per-case via `server.use(http.get(...))`. **Apex context:** the `/tenant` default must support a
  "no tenant" (apex) response so apex pages (`Municipalities`/`Municipality`, which render with
  `useTenant()===null`) work — expose that as a `renderWithProviders` option.
- **`web/src/test/renderWithProviders.tsx`:** the canonical render. Wraps the UI in the **real**
  `FlashProvider` → `TenantThemeProvider` → `AuthProvider` → `MemoryRouter` (mirroring `App.tsx`'s
  provider nesting; note prod puts `BrowserRouter` *outermost* in `main.tsx`, but none of these three
  providers use router hooks, so a `MemoryRouter` inside is functionally equivalent — call this out so
  no one later "fixes" it as a bug), with a configurable `route` (initial entry), an optional `path` +
  `<Routes><Route path element/></Routes>` so `useParams` works for slug pages, and an `apex?: boolean`
  option (drives the `/tenant` default → no-tenant). Returns RTL's result + a `userEvent.setup()`.
  Keep it small and the single way tests render pages.
- **Note — `web/src/lib/` already exists** (`slugify.ts`, `formErrors.tsx` from prior work): this
  effort **extends** `lib/`, doesn't create it. The frontend `lib/slugify.ts` is unrelated to the new
  backend `internal/slug` — do not conflate.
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
  (the union), and `geo(x): {[key:string]:unknown}` — a seam that casts a **strict, source-typed**
  geometry to the loose contract type at a **request-body API boundary**. **Scope (corrected):** use
  `geo()` only where the geometry is strictly typed at its source — i.e. `ApplyPanel` /
  `ApplicationWorkspace` building `{type:"Point",coordinates:[…]}` for `/moorings/validate`, `/propose`,
  `/grant`, `/applications`. It is **NOT** a universal geometry helper: casts that feed **TerraDraw**
  (`draw.addFeatures([… as never])` in `PermitMapEditor`/`AdminHarbor`) and `AdminHarbor`'s
  `saveGeom(geom: unknown)` map-draw casts are a *different* (TerraDraw-typing) boundary and are **out
  of scope** — they remain as-is (consistent with §7 migrating only AdminHarbor's non-map chrome). Small
  **unit test** (round-trips a Point/Polygon).
- **`lib/apiCall.ts`** (#5): a typed wrapper, e.g.
  `apiCall(fn, { flash, success?, errors?, onSuccess?, onError? })` that awaits `fn()` (an `api.X()`
  call), flashes `success` on 2xx (and runs `onSuccess(data)`), else flashes `errors[status] ?? "…"`,
  and returns `{ data, response }`. **Escape hatch:** an optional `onError(status, data) → boolean`
  that, when it returns true, **suppresses the flash** — for cases that map a status to an inline FIELD
  error (e.g. the **AdminPermitTypes save 409 → `fe.setFieldError("slug", …)` + scroll**, which must
  stay inline, never a flash). Pages that map a status to a field error use `onError` (or keep manual
  `response.status` handling). `apiCall` kills the repeated `if (status===409) flash.error(...)` chains
  for the common case. Covered via page integration tests (+ a small focused test).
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

**The `as never` casts fall into THREE categories — only the first two are removable:**

1. **Lazy body casts (removable):** a POST/PUT body object built as `Record<string,unknown>` that
   already matches the generated `*Input` (e.g. the AdminPermitTypes save body matches `PermitTypeInput`).
   Drop `as never`; the typed client validates the body. Import `components["schemas"][…]` where a named
   alias clarifies.
2. **Geometry boundary (route through `geo()`):** request bodies carrying strict source-typed geometry
   (ApplyPanel/ApplicationWorkspace `{type:"Point",…}`) — use the `geo()` seam (§5). NOT the TerraDraw /
   AdminHarbor-map casts (those stay).
3. **Dynamic path/verb templates (NOT removable — keep or refactor):** casts wrapping a
   runtime-interpolated path the typed client fundamentally can't check, e.g.
   `api.POST(\`/admin/applications/{id}/${verb}\` as never, …)` (`AdminApplications.tsx:139`,
   `MyApplications.tsx:95`, `ApplicationWorkspace.tsx:106`, `AdminHarbor.tsx:257,278`). The path is a
   string-literal union in `paths`; a template string isn't assignable. **Per call, decide:** refactor
   to a typed dispatch (a small `verb → typed api.POST(...)` switch/map) where it's clean, OR keep a
   localized, *commented* cast. Do NOT promise tsc-clean removal here.

**Reads:** delete `data as PermitType[]` and rely on openapi-fetch's response inference — BUT this is
not "exact match", budget for the *consuming* code: the admin local `PermitType`
(`AdminPermitTypes.tsx:18`) is **wider/looser** than the generated one (`billingPeriod: string` vs the
enum; `areaGeom?: Geom`), and it feeds mutable `Draft` state (`toDraft`) that re-narrows
`spatialMode`/`billingPeriod`. So: drop the *response* cast (generated → wider local is assignable), but
**keep a narrow local `Draft` type** for the editor state; only replace the *response alias* with the
generated type where the use sites don't fight it. Apply's local type IS a clean fit (generated
`ApplyPermitType` is looser: `spatialMode: string`, `billingPeriod: string`) — safe to drop its alias.
**tsc is the safety net** — dropping a cast surfaces any real mismatch; expect category-1/read to be
clean and budget time for category-3 + the Draft-narrowing reconciliation.

## 7. Page migration (#2/#5) + extend field validation

Convert the standard-layout admin/boater pages (`AdminPermitTypes`, `AdminUsers`, `Municipalities`,
`Municipality`, `MyApplications`, `AdminApplications`, `Apply`, `ApplicationWorkspace`) to **`PageShell`
+ the `ui` primitives + `format` + `apiCall`**. **Carve-out:** the **full-bleed map pages** — `Harbor`
(the public map, no standard shell) and `AdminHarbor` (map editor) — do NOT use `PageShell`; they keep
their map layout. AdminHarbor still adopts `format`/`apiCall`/`ui` primitives for its **non-map chrome**
(the side panel forms/buttons) only. Auth pages adopt the `ui`
primitives. **Extend `useFormErrors` field-level validation** to the high-value create forms — Apply's
apply form, Municipality create, AdminUsers create — so they show *where* the error is (red border +
message), matching the permit builder. Keep the §5 flash/inline carve-outs from the prior feature intact
(persistent states stay inline; transient → flash, now often via `apiCall`).

## 8. Integration tests to write (Workstream — the refactor's proof)

Using the harness, cover the flows the refactor touches (establish the pattern + guard against
regression). Each test: `renderWithProviders` at the page's route, MSW handlers for that page,
**`waitFor` the list *content*** (a row by accessible text — only `Apply` shows an actual spinner;
the admin pages render the shell immediately and populate an async list, so wait for a row, not a
spinner), then interact + assert accessible text/roles. **Flash-timing note:** success flashes
auto-dismiss at **4000ms** (`FlashProvider.tsx`) while RTL `waitFor` defaults to 1000ms — to assert a
success toast *appears then disappears*, use `vi.useFakeTimers()` or an extended `waitFor` timeout;
**error flashes persist** (trivial to assert). Prefer asserting the toast *appears* (and the resulting
state change) over asserting its disappearance.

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
