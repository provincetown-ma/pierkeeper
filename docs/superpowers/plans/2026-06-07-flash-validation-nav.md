# Reusable flash messages + field validation + permit nav — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A reusable top-of-viewport flash/toast system used for transient action feedback across every page, field-level validation on the permit-types builder, and a breadcrumb between a single permit and all permits.

**Architecture:** A `FlashProvider` context + `useFlash()` hook render a portal-mounted top-center viewport (success/info auto-dismiss, errors persist). Pages route their *transient* `msg`/`error` messages to flash while *persistent/terminal* states stay inline (explicit carve-outs). A `useFormErrors` helper drives per-field red-border errors on the permit builder. Frontend only — no backend/contract changes.

**Tech Stack:** React + Vite + TypeScript + Tailwind + React Router; generated OpenAPI client (`@harbor/core`).

**Spec:** `docs/superpowers/specs/2026-06-06-flash-validation-nav-design.md`

---

## Conventions (every task)
- **Gate:** `pnpm --filter web build` (`tsc -b && vite build`) MUST pass — there is **no JS test runner**, so tsc + review are the safety net. Removing a local `msg`/`setMsg` leaves dangling refs → tsc catches those; **semantic** mistakes (flashing a message that should stay inline) are caught only by review/smoke, so honor the §5 carve-outs exactly.
- Consume the generated client in `packages/core` (do NOT hand-edit `schema.ts`); no backend change, so `make generate && git diff --exit-code` must stay clean (don't touch OpenAPI). Match existing Tailwind + the `Notice` palette. `usePageTitle` stays on every page (convention #13). Commit after each task; trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Branch `flash-validation-nav` off master.
- **The flash-vs-inline split (the load-bearing rule):** transient *action results* → `flash.*`; persistent/terminal states (confirmations that replace the form, not-found bodies, drawing instructions, missing-token, field-level validation, placement `reasons`) → **stay inline**. See spec §3/§5.

## File map
| File | Responsibility |
|---|---|
| `web/src/flash/FlashProvider.tsx` (new) | context + `useFlash()` + portal-mounted `FlashViewport` |
| `web/src/lib/formErrors.ts` (new) | `useFormErrors()` + `fieldBorder()` + `<FieldError>` |
| `web/src/App.tsx` | wrap the tree in `<FlashProvider>` (outermost) |
| `web/src/pages/AdminPermitTypes.tsx` | flash + field validation + breadcrumb |
| `web/src/pages/{Municipalities,Municipality,AdminUsers,AdminApplications,MyApplications,ApplicationWorkspace}.tsx` | transient `msg` → flash (carve-outs) |
| `web/src/pages/{Apply}.tsx`, `web/src/map/ApplyPanel.tsx` | transient submit error → flash (keep reasons/notFound inline) |
| `web/src/pages/AdminHarbor.tsx` | results → flash, **keep drawing instructions inline** |
| `web/src/pages/{Login,Register,SetPassword}.tsx` | transient submit error `Notice` → flash (keep terminal `Notice`s) |

---

## Phase A — the reusable primitives

### Task A1: Flash system (provider + hook + viewport)

**Files:** `web/src/flash/FlashProvider.tsx` (new), `web/src/App.tsx`.

- [ ] **Step 1 — read** `web/src/auth/ui.tsx` (the `Notice` component's kinds + classes — reuse the palette: error `bg-red-50 text-red-700`, success `bg-green-50 text-green-700`, info `bg-slate-100 text-slate-600`, `rounded-lg px-3 py-2 text-sm`), `web/src/App.tsx` (the `TenantThemeProvider`/`AuthProvider`/`Routes` nesting), `web/src/main.tsx` (plain `createRoot`, no SSR — `document.body` portal is safe), and `web/src/map/ApplyPanel.tsx`/`Harbor.tsx` (map overlays top out at `z-20`, so the viewport needs `z-[100]`).

- [ ] **Step 2 — `FlashProvider.tsx`:** implement:
  ```tsx
  type FlashKind = "error" | "success" | "info";
  type Flash = { id: number; kind: FlashKind; text: string };
  ```
  - A context exposing `{ error(text), success(text), info(text), dismiss(id) }`. Internally a `useState<Flash[]>`, an id counter via `useRef(0)` (plain increment — browser code, no Date.now concern). `push(kind, text)` appends `{id, kind, text}`; if `kind !== "error"`, schedule `setTimeout(() => dismiss(id), 4000)` (store/clear timers in a ref so dismiss cancels). Optional: skip pushing if the newest message has identical `kind+text` (cheap de-dupe).
  - `FlashProvider` renders `{children}` plus `<FlashViewport flashes={...} onDismiss={dismiss} />`.
  - **`FlashViewport`** uses `createPortal(<div …>, document.body)`: a `fixed top-4 left-1/2 -translate-x-1/2 z-[100] flex flex-col gap-2 w-[min(92vw,28rem)]` container, `role="status" aria-live="polite"`. Each flash is a card: the kind's palette classes + `shadow-lg border` + `flex items-start justify-between gap-3 cursor-pointer`, clicking the card calls `onDismiss(id)`, with a `×` button (`aria-label="Dismiss"`) on the right. Keep transitions minimal (a subtle fade is fine; respect `motion-reduce`).
  - Export `useFlash()` (throws if used outside the provider) and `FlashProvider`.

- [ ] **Step 3 — `App.tsx`:** wrap the existing tree so `FlashProvider` is **outermost** (above `TenantThemeProvider`), so `useFlash` is available everywhere and the viewport always mounts. No route change.

- [ ] **Step 4** — `pnpm --filter web build` passes (the provider compiles + is mounted, even before any page uses it). Commit: `feat(web): reusable flash/toast system (useFlash + portal viewport)`.

### Task A2: Field-error helper

**Files:** `web/src/lib/formErrors.ts` (new).

- [ ] **Step 1 — implement** a small, pure module:
  ```tsx
  export function useFormErrors() {
    const [errors, setErrors] = useState<Record<string, string>>({});
    return {
      errors,
      setErrors,
      setFieldError: (name: string, msg: string) => setErrors((e) => ({ ...e, [name]: msg })),
      clearField: (name: string) => setErrors((e) => { const c = { ...e }; delete c[name]; return c; }),
      clearPrefix: (prefix: string) => setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith(prefix)))),
      clearAll: () => setErrors({}),
    };
  }
  export const fieldBorder = (err?: string) => (err ? "border-red-400" : "border-slate-300");
  export function FieldError({ msg }: { msg?: string }) {
    return msg ? <span className="block text-xs text-red-600 mt-1">{msg}</span> : null;
  }
  ```
  (`clearPrefix` exists so the permit builder can drop all `field.*` errors when the custom-fields array reorders.)
- [ ] **Step 2** — `pnpm --filter web build` passes. Commit: `feat(web): useFormErrors + fieldBorder + FieldError helpers`.

## Phase B — permit-types page (flash + validation + breadcrumb)

### Task B1: AdminPermitTypes — field validation, flash, breadcrumb

**Files:** `web/src/pages/AdminPermitTypes.tsx`.

- [ ] **Step 1 — flash the transient `msg`.** Replace the `const [msg, setMsg]` state + its top-of-form `{msg && <div className="bg-amber-50…">}` render with `useFlash()`: the load-failure ("That permit type wasn't found." at the by-slug fallback) and the generic save failure → `flash.error(...)`; a successful save → `flash.success("Permit type saved.")`. (Keep the URL/draft logic; only the message display changes.)
- [ ] **Step 2 — field validation.** Add `const fe = useFormErrors()`. In `save()`, `fe.clearAll()` then recompute per-field: `name`/`glCode` required, `priceDollars` valid+≥0, `waitlistFeeDollars` valid+≥0 **only when `draft.waitlistEnabled`** (the input only renders then, `:431-454` — never set an error on the hidden input), `capacity` ≥1 when `capacityMode==="fixed"`, each custom field (`field.${i}.label` required; `field.${i}.options` non-empty when `type==="select"`), and **slug format** (new client check: a non-empty slug must match `^[a-z0-9]+(?:-[a-z0-9]+)*$` — matches the server regex in `permits/service.go:34` — → `fe.setFieldError("slug", "Use lowercase letters, numbers, and hyphens.")`). If any error: `flash.error("Please fix the highlighted fields.")`, **scroll/focus the first errored input** (see below), and return. Render every checked input with `className={... ${fieldBorder(fe.errors.x)}}` + `<FieldError msg={fe.errors.x} />`. Clear a field's error on its edit (slug already clears via `setSlug`; do the same for the others via the `up()` path or each input's onChange). In `addField`/`removeField`/`moveField`, call `fe.clearPrefix("field.")`. **Do NOT** add a field error for the `when_full`+`unlimited` case — its existing inline amber hint (`:445-447`) stays.
  - **Scroll-to-first (the inputs have no ids today):** give each validated input a stable `id={\`pt-${key}\`}` (`pt-name`, `pt-slug`, `pt-glCode`, `pt-priceDollars`, `pt-waitlistFeeDollars`, `pt-capacity`, and `pt-field-${i}-label`/`pt-field-${i}-options`). After setting errors, walk a defined key order (`name, slug, glCode, priceDollars, waitlistFeeDollars, capacity, field.0.label, field.0.options, field.1.label, …`), find the first present in `fe.errors`, and `document.getElementById(\`pt-…\`)?.scrollIntoView({block:"center"})` + `.focus()`.
  - **Slug error replaces `slugError`:** remove the old `slugError` state entirely and use `fe.errors.slug`. Update ALL its sites: the `setSlug` clear (`:170` → `fe.clearField("slug")`), the **two URL-effect clears** (`:139/:147` → `fe.clearField("slug")`), and the save 409 (`:258` → `fe.setFieldError("slug", "That link is already taken — pick another.")`). **Preserve the either/or render** (`:342-348`): show `<FieldError msg={fe.errors.slug}/>` when present, ELSE the existing "shareable apply link" helper hint — don't drop the hint or double-render.
  - Area-mode geometry-missing + generic server save failure → `flash.error(...)` (not a single input → flash, not a field error).
- [ ] **Step 3 — breadcrumb.** When `draft` is open (the editor, which replaces the list), render a breadcrumb at the top of the form: a `Link to="/admin/permit-types"` labeled **"Permit types"** (brand/slate link color) + ` / ` + `<span className="text-slate-500">{draft.name || "New permit type"}</span>`. The "← Back to map" link + Cancel button stay.
- [ ] **Step 4** — `pnpm --filter web build` passes; manually reason through: an invalid form highlights fields + flashes the summary; a save success flashes; the breadcrumb's "Permit types" returns to the list. Commit: `feat(web): permit builder field validation + flash + breadcrumb`.

## Phase C — migrate the rest (transient → flash, keep carve-outs)

### Task C1: Straightforward admin/boater pages

**Files:** `web/src/pages/{Municipalities,AdminUsers,AdminApplications,MyApplications,ApplicationWorkspace}.tsx`, `web/src/pages/Apply.tsx`, `web/src/map/ApplyPanel.tsx`.

- [ ] **Step 1 — `Municipalities.tsx`, `AdminUsers.tsx`:** replace the slate `{msg && <div>}` action box + its `msg` state with `useFlash()` (create/save success → `flash.success`, 400/409/errors → `flash.error`).
- [ ] **Step 2 — `MyApplications.tsx`:** the top-of-page transient `msg` → flash. **`AdminApplications.tsx` is a CARVE-OUT — do NOT blanket-convert it.** Its only `msg` states are **control-adjacent inline errors**, not top banners: `InlineGrant` (`:323`, rendered `:361` next to the Grant button) and `ChargeRow` (`:409`, rendered `:490` next to Record/Void). Per the spec §3 adjacent-error rule, **leave these inline** (flashing them detaches the error from its control). Touch `AdminApplications.tsx` only if it also gains a top-level transient message — it doesn't, so leave it unchanged.
- [ ] **Step 3 — `ApplicationWorkspace.tsx`:** the transient `msg` (~`:162`) → flash; **KEEP INLINE** the persistent placement `validity.reasons` (~`:173`).
- [ ] **Step 4 — `Apply.tsx` + `map/ApplyPanel.tsx`:** route the transient submit `error` to `flash.error` — `Apply.tsx` (`error` state ~`:179`, rendered ~`:317`) and `ApplyPanel.tsx` (the **single** `error` state declared `:28`, rendered `:102` — these are declare+render of one message, not two). **KEEP INLINE** in `ApplyPanel.tsx`: BOTH the `blocked`/placement `reasons` box (`:81-85`) AND the **unavailable-mooring** box (`:86-88` "This mooring isn't available." — a persistent status), and in `Apply.tsx` the `notFound` terminal body (~`:99`).
- [ ] **Step 5** — for EACH file confirm no remaining transient `{msg && <div…>}` and that the kept-inline states are untouched. `pnpm --filter web build` passes. Commit: `feat(web): route transient page messages through flash (admin + apply)`.

### Task C2: Municipality (split not-found) + AdminHarbor (keep instructions)

**Files:** `web/src/pages/Municipality.tsx`, `web/src/pages/AdminHarbor.tsx`. These two need care — read each fully first.

- [ ] **Step 1 — `Municipality.tsx`:** `msg` is used for BOTH a terminal not-found body (`:43` `setMsg("Municipality not found.")` rendered as the whole page at `:138` `{msg || "Loading…"}` when `m` is null) AND a transient action banner (`:155`). Introduce a separate local `notFound` boolean (or null-state) for the terminal case — render the page body off that, NOT flash. Route only the transient banner (`:155`) AND `locStatus` (`:192`, the location-save result — note it's its OWN state with a `setTimeout`-based auto-clear at `:65`; **drop that timer** when moving to flash, since flash owns dismissal) through `flash`. Verify the not-found page still shows "Municipality not found." (not "Loading…" forever).
- [ ] **Step 2 — `AdminHarbor.tsx`:** the single `msg` state is OVERLOADED with transient results AND persistent drawing instructions. **Trace EVERY `setMsg(...)` site and classify before editing.** Introduce a separate local `hint` state for the **persistent instructions** — `:289` "Draw the boundary… double-click to finish", `:311` "Editing "{name}"…", `:301` (the non-empty "no boundary to edit yet" branch) — rendered inline as today. Route the discrete **results** through `flash`: `:132` "Saved …", `:136` "Failed to save …", `:265` "Enter valid lat/lng.", `:333` "Nothing to save …", `:337` "Boundary saved.", `:348` "Invalid coordinates…", `:352` "Boundary updated from coordinates.", `:369` "Saved harbor settings …". (`:301`'s empty-string success branch just clears the `hint`.) **Leave UNRELATED inline elements alone:** the instruction `<p>` at `:440` (`{active==="harbor" && <p>…double-click to finish.</p>}`) and the `editHarborId` instruction box at `:417-422` are NOT the `msg` state — do not touch them. **Auto-dismissing instructions would break the mapping UX — do not flash them.**
- [ ] **Step 3** — `pnpm --filter web build` passes; reason through: the harbor editor still shows the drawing instructions persistently while drawing, and only "Saved"/"Invalid coordinates" flash; the Municipality not-found page still reads "Municipality not found." Commit: `feat(web): flash transient results on Municipality + AdminHarbor (keep instructions/not-found inline)`.

### Task C3: Auth submit errors → flash (keep terminal Notices)

**Files:** `web/src/pages/{Login,Register,SetPassword}.tsx`. (Do NOT touch `RequestReset.tsx`, `VerifyEmail.tsx`, or remove `auth/ui.tsx`'s `Notice` — those keep their persistent `Notice`s.)

- [ ] **Step 1 — `Login.tsx`:** the transient `{error && <Notice kind="error">}` (`:28`) submit-error → `flash.error(...)` (drop the local `error` state's error-display path; the form stays).
- [ ] **Step 2 — `Register.tsx`:** the transient submit error (`:38`) → `flash.error`; **KEEP** the `exists`/"already exists" info `Notice` (`:33`) inline. `SetPassword.tsx`: the transient submit error (`:38`) → `flash.error`; **KEEP** the missing-token `Notice` (`:30`) inline (terminal page state).
- [ ] **Step 3 — confirm `Notice` still imported/used** (it serves the kept-inline states + RequestReset/VerifyEmail — do not remove it). The auth pages are inside `AuthProvider`, which is inside `FlashProvider`, so `useFlash()` is available. `pnpm --filter web build` passes. Commit: `feat(web): route auth submit errors through flash (keep terminal notices)`.

## Phase D — docs + ship

### Task D1: CLAUDE.md + full gate (controller ships)

- [ ] **Step 1 — CLAUDE.md:** add a short note (in the web/conventions area) that transient action feedback uses the **flash system** (`web/src/flash`, `useFlash()`), persistent/terminal states stay inline, and forms use `web/src/lib/formErrors` for field-level errors; permit types have a breadcrumb. Keep it brief.
- [ ] **Step 2 — full gate:**
  ```
  cd backend && HARBOR_TEST_DATABASE_URL="postgres://arelenglish@localhost:5433/postgres?sslmode=disable" go test ./... -timeout 300s   # unchanged — sanity only
  cd .. && pnpm --filter web build && export PATH="$PATH:$(go env GOPATH)/bin" && make generate && git diff --exit-code
  ```
  (Backend is untouched; the go test + clean `make generate` diff confirm we changed nothing server-side.) Also grep `grep -rn "bg-amber-50\|bg-slate-100 text-slate-700" web/src/pages` to spot any leftover ad-hoc transient box that should have moved (allow the deliberate inline carve-outs).
- [ ] **Step 3** — controller runs superpowers:finishing-a-development-branch: merge `flash-validation-nav` → master, push (Railway deploys the SPA), then smoke on `provincetown.harbormaster.boats`: a save success flashes top-center + auto-dismisses; a forced error flashes + persists; the permit builder highlights bad fields; the breadcrumb returns to the list; the harbor editor still shows persistent drawing instructions.

## Definition of done (spec §11)
One flash system carries transient action feedback on every page (ad-hoc transient boxes + the three transient auth `{error && <Notice>}` are gone; persistent/terminal states stay inline; `Notice` kept for those); the permit builder shows field-level errors (red border + message, scroll-to-first, `field.${i}` keys) + a summary flash; a breadcrumb moves single ↔ all permits. `pnpm --filter web build` passes, `usePageTitle` intact, no backend/contract change.
