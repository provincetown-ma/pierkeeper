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

## 5. Migration — every page's transient messages → flash

Replace the page-local transient `msg`/`error` state + its inline render with `useFlash()` calls,
keeping ONLY the inline cases from §3. Pages:

- **`AdminPermitTypes.tsx`** — the top `msg` box → flash; keep the new **field errors** + the `slug`
  field error inline (§6).
- **`Municipalities.tsx`, `Municipality.tsx`, `AdminUsers.tsx`** — the slate `msg` boxes → flash
  (create/save success + 400/409 errors).
- **`AdminHarbor.tsx`, `ApplicationWorkspace.tsx`** — the compact sidebar `msg` → flash.
- **`MyApplications.tsx`, `AdminApplications.tsx`** — `msg` → flash.
- **`Apply.tsx` / `map/ApplyPanel.tsx`** — submit success/error → flash; **keep inline**: Apply's
  `notFound` terminal body and `ApplyPanel`'s server placement `reasons`.
- **Auth (`pages/Login,Register,SetPassword,RequestReset` + `auth/ui.tsx`)** — submit **errors** →
  `flash.error`; **keep inline** RequestReset's terminal "sent" confirmation (a page state that
  replaces the form — render it as a simple inline element, not an auto-dismissing toast). Retire the
  `Notice` component's transient-error usage; if no inline use remains, remove `Notice` (else keep it
  only for the terminal confirmation). Auth pages call `useFlash()` (the provider wraps `AuthProvider`,
  so it's available).

After migration, no page should keep an ad-hoc `{msg && <div className="bg-amber-50…|bg-slate-100…">}`
transient box (grep for the pattern to confirm none remain except intentional inline/terminal states).

## 6. Field-level validation (reusable + permit builder)

Files (new): `web/src/lib/formErrors.ts`.

- **`useFormErrors()`** → `{ errors: Record<string,string>, setFieldError(name,msg), clearField(name),
  clearAll(), setErrors }`. **`fieldBorder(err?)`** → `err ? "border-red-400" : "border-slate-300"`.
  A small **`<FieldError msg?>`** component renders `msg && <span className="block text-xs
  text-red-600 mt-1">{msg}</span>` (matching the existing slug-error style).
- **Apply to `AdminPermitTypes.tsx` `save()`** (the explicit ask): build the `errors` map up front for
  **every** checked field — `name` (required), `glCode` (required), `priceDollars` (valid, ≥0),
  `waitlistFeeDollars` (valid, ≥0 when shown), `capacity` (≥1 for fixed), each custom field
  (label present; `select` needs ≥1 option), area geometry (when area mode), and `slug` format. Set a
  field error per failing input; render each input with `fieldBorder(errors.x)` + `<FieldError
  msg={errors.x}>`; on any error, raise ONE `flash.error("Please fix the highlighted fields.")` and
  **scroll/focus the first errored field**. Clear a field's error on edit (already done for slug).
  Server **409** → `setFieldError("slug", "That link is already taken — pick another.")`; a server save
  failure → `flash.error("Couldn't save the permit type.")`.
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
persist, ×/click dismiss, stacked) is used for transient action feedback on **every** page (the ad-hoc
inline boxes and the auth `Notice` transient-error usage are gone); the permit-types builder shows
**field-level** errors (red border + message, scroll-to-first) plus a summary flash; a **breadcrumb**
moves between a single permit and all permits. `pnpm --filter web build` passes, `usePageTitle` intact,
no backend changes.
