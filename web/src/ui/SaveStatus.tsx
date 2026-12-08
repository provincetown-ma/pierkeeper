import type { AutosaveStatus } from "../lib/useAutosave";

/**
 * Shared autosave status line for inline forms and map editors.
 *
 * Always keeps a polite live region mounted so screen readers announce
 * changes reliably when the status moves from idle to pending, saving, saved, or error.
 */
export function SaveStatus({
  status,
  error,
  onRetry,
  className = "",
}: {
  status: AutosaveStatus;
  error?: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`inline-flex flex-wrap items-center gap-2 text-xs ${className}`.trim()}
    >
      {status === "pending" && <span className="text-slate-500">Changes waiting to be saved</span>}
      {status === "saving" && <span className="text-slate-500">Saving…</span>}
      {status === "saved" && <span className="text-emerald-700">Saved ✓</span>}
      {status === "error" && (
        <>
          <span className="text-red-600">{error || "Could not save changes."}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="font-medium text-red-700 underline hover:text-red-800"
            >
              Retry
            </button>
          )}
        </>
      )}
    </span>
  );
}
