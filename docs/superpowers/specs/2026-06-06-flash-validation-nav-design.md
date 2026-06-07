# Reusable flash messages + field validation + permit nav — design

**Date:** 2026-06-06
**Status:** Design (approved to write spec)
**Scope:** Frontend only (`web/`). No backend/contract changes.

## 1. Summary

Three coupled UX improvements: (1) a **reusable flash/toast system** at the top of the viewport,
adopted across **every** page (retiring the inconsistent ad-hoc inline message boxes and the
auth-only `Notice`); (2) **field-level form validation** so users see *where* an error is (focused on
the permit-types builder, with a reusable helper); (3) a **breadcrumb** on the permit-types editor so
users move intuitively between a single permit and all permits.

## 2. Locked decisions (with the user)

1. **Migrate every page** onto the flash system (not just the permit pages) — including the auth pages.
2. **Behavior:** top-center stack; **success/info auto-dismiss (~4s)**, **errors persist** until
   dismissed; every message has a × and is click-to-dismiss; messages stack.
3. **Breadcrumb** nav for single ↔ all permits.

## 3. The split: flash vs inline (the guiding principle)

- **Flash (top-of-viewport, transient):** the *result of an action* the user just took — "Saved",
  "Couldn't save the permit type", a duplicate-email/duplicate-slug conflict that isn't tied to a
  specific visible field, a load failure, a generic API error. These replace the ad-hoc inline
  `{msg && <div…>}` boxes everywhere.
- **Inline (stays in the page, persistent):**
  - **Field-level validation errors** (red border + text by the input) — "where the error is".
  - **Terminal/page states that replace the form** — e.g. RequestReset's "Check your email" sent
    confirmation, Apply's "that permit type isn't available" not-found body, `ApplyPanel`'s
    server placement `reasons` (must stay visible while the user repositions). These are NOT
    transient toasts and must not auto-vanish.

This split satisfies both asks: a flash at the top for action feedback, and inline field errors so a
user sees exactly which field is wrong.

## 4. Flash system (reusable core)

Files (new): `web/src/flash/FlashProvider.tsx`, `web/src/flash/FlashViewport.tsx` (or one file).

- **`FlashProvider`** — a React context holding `Flash[] = {id, kind: 'error'|'success'|'info', text}`.
  Mounted **once at the app root** in `web/src/App.tsx`, wrapping the existing
  `TenantThemeProvider`/`AuthProvider`/`Routes` (so every page AND provider can flash). It renders its
  children + the viewport.
- **`useFlash()`** → `{ error(text), success(text), info(text), dismiss(id) }`. `flash.error(...)`
  etc. push a message (unique id from a module-scoped counter / `useRef`, NOT `Date.now`-dependent in a
  way that matters — this is browser code, plain ids are fine). Optional: collapse an immediate exact
  duplicate (same kind+text) to avoid spamming — nice-to-have, keep simple.
- **`FlashViewport`** — rendered via a **React portal to `document.body`** (escapes any transformed
  ancestor / map overlay stacking context), `fixed` near the top, horizontally centered, a high
  z-index (e.g. `z-[100]`), `max-w` + responsive, a vertical stack with small gaps. Each message is a
  card reusing the existing `Notice` palette — error `bg-red-50 text-red-700`, success
  `bg-green-50 text-green-700`, info `bg-slate-100 text-slate-600` — with `rounded-lg`, a subtle
  shadow/border, padding matching `Notice` (`px-3 py-2 text-sm`), and a **× close** button. On add, a
  non-error message schedules auto-dismiss after ~4000ms (cleared if dismissed earlier); errors have no
  timer. Clicking the card (or ×) dismisses it. Respect `prefers-reduced-motion` for any enter/leave
  transition (keep transitions minimal).
- **Accessibility:** the viewport is an `aria-live="polite"` region (errors `assertive` is optional);
  each message dismiss button has an `aria-label`.

## 5. Migration — transient messages → flash, with explicit keep-inline carve-outs

**CRITICAL:** only *transient action results* move to flash. Many `msg`/`Notice` usages are
*persistent page states* (terminal confirmations, not-found bodies, step-by-step drawing instructions,
missing-token states) that **must stay inline** — auto-dismissing or removing them is a real UX
regression that **tsc will NOT catch** (only review/smoke will). Migrate per the carve-outs below.

**→ flash (transient results):**
- **`AdminPermitTypes.tsx`** — the top `msg` box (save success / generic save failure / load failure)
  → flash; keep the new **field errors** + the `slug` field error inline (§6).
- **`Municipalities.tsx`, `AdminUsers.tsx`** — the slate `msg` action-result boxes → flash.
- **`Municipality.tsx`** — **only** the transient action banner (`Municipality.tsx:155`) → flash, AND
  `locStatus` (`:192`, the "saved/couldn't save" location-picker result) → flash. **KEEP INLINE:** the
  **not-found terminal body** — `:43` `setMsg("Municipality not found.")` is rendered as the whole page
  body at `:138` (`{msg || "Loading…"}`) when `m` is null; do NOT route that through flash or the page
  shows "Loading…" forever. Use a separate local `notFound`/null-state for that, independent of flash.
- **`AdminApplications.tsx`, `MyApplications.tsx`** — `msg` → flash.
- **`ApplicationWorkspace.tsx`** — the transient `msg` (`:162`) → flash; **KEEP INLINE** the persistent
  placement `validity.reasons` display (`:173`).
- **`Apply.tsx` / `map/ApplyPanel.tsx`** — the transient submit `error` (`Apply.tsx:179`/`ApplyPanel.tsx:28`)
  → flash; **KEEP INLINE** Apply's `notFound` terminal body (`Apply.tsx:99`) and `ApplyPanel`'s server
  placement `reasons` (`:82`).
- **Auth submit errors only:** `Login.tsx:28`, `Register.tsx:38`, `SetPassword.tsx:38` — the
  `{error && <Notice kind="error">}` submit-error → `flash.error`.

**KEEP INLINE / DO NOT migrate (persistent or terminal states):**
- **`AdminHarbor.tsx`** — its single `msg` state is OVERLOADED: flash only the discrete *results*
  (`:132` "Saved …", `:337` "Boundary saved.", `:348` "Invalid coordinates…"), but the **drawing
  instructions must stay inline** (`:289` "Draw the boundary… double-click to finish", `:311`
  "Editing "{name}" — drag a vertex…", `:301` "no boundary to edit yet") — auto-dismissing them after
  4s breaks the mapping UX. Cleanest: introduce a separate local `hint` state for the persistent
  instructions and route only the transient results to flash. (This page needs care — call it out in
  the plan as the trickiest migration.)
- **`RequestReset.tsx:25`** — the terminal "sent" confirmation (replaces the form) stays inline.
- **`Register.tsx:33`** (the "already exists" info notice), **`SetPassword.tsx:30`** (missing-token
  page state), **`VerifyEmail.tsx:27-29`** (pending/ok/error verification states — ALL terminal page
  bodies) stay inline.
- The `Notice` component is **kept** (it still serves the persistent states above). Only the three
  transient `{error && <Notice kind="error">}` submit-error usages flip to `flash.error`.

Auth pages call `useFlash()` (the provider wraps `AuthProvider`, so it's available). After migration,
no page keeps an ad-hoc *transient* `{msg && <div className="bg-amber-50…|bg-slate-100…">}` action box;
the persistent/terminal states above remain as deliberate inline elements.

## 6. Field-level validation (reusable + permit builder)

Files (new): `web/src/lib/formErrors.ts`.

- **`useFormErrors()`** → `{ errors: Record<string,string>, setFieldError(name,msg), clearField(name),
  clearAll(), setErrors }`. **`fieldBorder(err?)`** → `err ? "border-red-400" : "border-slate-300"`.
  A small **`<FieldError msg?>`** component renders `msg && <span className="block text-xs
  text-red-600 mt-1">{msg}</span>` (matching the existing slug-error style).
- **Apply to `AdminPermitTypes.tsx` `save()`** (the explicit ask): on submit, **`clearAll()` then
  recompute** the `errors` map for every checked field — `name` (required), `glCode` (required),
  `priceDollars` (valid, ≥0), `waitlistFeeDollars` (valid, ≥0 when the waitlist section is shown),
  `capacity` (≥1 for `fixed`), and each **custom field**. Render each top-level input with
  `fieldBorder(errors.x)` + `<FieldError msg={errors.x}>`; on any error, raise ONE
  `flash.error("Please fix the highlighted fields.")` and **scroll/focus the first errored field**.
  Clear a field's error on edit (as the slug already does).
  - **Custom-fields array keying:** `draft.fields` is an array rendered by index; use **composite
    keys** `field.${i}.label` and `field.${i}.options`, rendered on the corresponding row's inputs.
    Because `addField`/`removeField`/`moveField` (`AdminPermitTypes.tsx:174-193`) reindex the array,
    those handlers must **clear all `field.*` errors** (errors are only re-set on the next `save()`),
    so a stale error can't point at the wrong row.
  - **`slug` format is a NEW client check** (today the slug error comes only from the server 409 — no
    client format check exists). Validate the slug against the server regex
    `^[a-z0-9]+(?:-[a-z0-9]+)*$` and set `errors.slug` if a non-empty slug is malformed. Server **409**
    on save → `setFieldError("slug", "That link is already taken — pick another.")`.
  - **Do NOT double-render the `when_full` + `unlimited` message:** that case already shows an inline
    amber helper hint (`:445-447`). Keep that single existing inline hint; do not also add it as a
    `useFormErrors` field error.
  - Area-mode geometry-missing and a generic server save failure → `flash.error(...)` (these aren't a
    single input, so they're flash, not field errors).
- The helper is available for other forms to adopt later; this task only wires the permit builder
  (and any form already doing client-side required checks may adopt it opportunistically — not required).

## 7. Breadcrumb nav (permit types)

In `AdminPermitTypes.tsx`, when a `draft` is open (editor visible — the list is hidden), render a
breadcrumb at the top of the editor: **"Permit types / {draft.name || 'New permit type'}"**, where the
**"Permit types"** segment is a `Link`/button to `/admin/permit-types` (closing the editor via the
existing slug-route behavior). The existing page-level "← Back to map" link and the form's Cancel
button stay. Clicking a list row already navigates into a permit ("forth"); the breadcrumb is the
clear "back". (Small, styled to match — `text-sm`, the "Permit types" segment in the brand/`slate`
link color, the current name in `slate-500`.)

## 8. App-shell wiring

`web/src/App.tsx`: wrap the provider tree in `<FlashProvider>` (outermost, so the viewport is always
mounted and `useFlash` is available to `AuthProvider`/`TenantThemeProvider` consumers and every route).
No change to `main.tsx` required (the portal targets `document.body`). No new route.

## 9. Testing & conventions

- The frontend has **no JS test runner**; the gate is `pnpm --filter web build` (tsc strict) — it must
  pass. Because flash touches every page, correctness leans on the spec-compliance + code-quality
  reviews + the build (type errors catch missed `msg` references after removal).
- `usePageTitle` stays on every page (convention #13). Styling matches existing Tailwind. No backend,
  OpenAPI, or generated-code changes — `make generate && git diff --exit-code` stays clean.
- Manual smoke (documented in the plan, run by the controller post-merge against
  `provincetown.harbormaster.boats`): a save error flashes top-center and persists; a success flashes
  and auto-dismisses; an invalid permit form highlights the bad fields + flashes a summary; the
  breadcrumb returns to the list.

## 10. Out of scope / future

- A confirm/undo affordance in flashes (e.g. "Deleted — undo") — not now.
- Migrating field-level validation onto every form (only the permit builder + the reusable helper now).
- A global error boundary / network-failure interceptor — separate concern.

## 11. Definition of done

One flash system (`useFlash` + a portal-mounted top-center viewport; success/info auto-dismiss, errors
persist, ×/click dismiss, stacked) carries **transient action feedback** on every page; the ad-hoc
inline transient `msg` boxes and the three transient `{error && <Notice>}` auth submit-errors are gone,
while the deliberate **persistent/terminal states stay inline** (per §5: AdminHarbor drawing
instructions, Municipality not-found, RequestReset "sent", SetPassword missing-token, Register exists,
VerifyEmail states, Apply/ApplyPanel/Workspace placement reasons — and the `Notice` component is kept
for these). The permit-types builder shows **field-level** errors (red border + message,
scroll-to-first, composite keys for the custom-fields array) plus a summary flash; a **breadcrumb**
moves between a single permit and all permits. `pnpm --filter web build` passes, `usePageTitle` intact,
no backend changes.
