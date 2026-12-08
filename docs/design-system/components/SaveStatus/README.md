The status line for forms and map editors that use `useAutosave` (`web/src/lib/useAutosave.ts`).

- Always renders a polite live region (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`), even when `status` is `idle`.
- Shows one of four states:
  - `pending`: `Changes waiting to be saved` (`text-slate-500`)
  - `saving`: `Saving…` (`text-slate-500`)
  - `saved`: `Saved ✓` (`text-emerald-700`)
  - `error`: the `error` message or `Could not save changes.` (`text-red-600`) with a `Retry` button when `onRetry` is provided.
- Use `SaveStatus` beside `Done` or shape controls in autosave editors. Keep `SaveButton` for explicit edit-in-place forms.

Source: `web/src/ui/SaveStatus.tsx`.
