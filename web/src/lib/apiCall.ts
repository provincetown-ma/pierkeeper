import type { useFlash } from "../flash/FlashProvider";

/** The flash API surface returned by useFlash(). */
type FlashApi = ReturnType<typeof useFlash>;

// openapi-fetch returns a discriminated union; this covers both branches generically.
type ApiResult<T> = {
  data?: T;
  error?: unknown;
  response: Response;
};

/**
 * Run an api.X() call and surface the outcome through flash, with an escape hatch for
 * status → field-error mapping.
 *
 * @param fn       - The api call to invoke, e.g. `() => api.POST("/foo", { body })`.
 * @param opts.flash    - The flash context from useFlash().
 * @param opts.success  - Flash success message shown on a 2xx response (omit to skip).
 * @param opts.errors   - Map of HTTP status → message for known error statuses.
 * @param opts.onSuccess - Called with the response data when the request succeeds.
 * @param opts.onError  - Called with (status, body) on error, where body is the parsed
 *                        error response (an ErrorResponse { message, field } for
 *                        endpoints that validate). Return true to SUPPRESS the flash
 *                        (used when the status maps to an inline field error).
 *
 * @returns The raw ApiResult so callers can inspect status/data when needed.
 */
export async function apiCall<T>(
  fn: () => Promise<ApiResult<T>>,
  opts: {
    flash: FlashApi;
    success?: string;
    errors?: Record<number, string>;
    onSuccess?: (data?: T) => void;
    onError?: (status: number, data?: unknown) => boolean;
  },
): Promise<ApiResult<T>> {
  const res = await fn();
  if (res.response.ok) {
    if (opts.success) opts.flash.success(opts.success);
    opts.onSuccess?.(res.data);
  } else {
    const status = res.response.status;
    // Hand the handler the ERROR body: openapi-fetch parses a non-2xx body into
    // `error`, not `data`, and that body is where an ErrorResponse { message, field }
    // lives. Fall back to data so a caller inspecting a 2xx-shaped body still works.
    const suppress = opts.onError?.(status, res.error ?? res.data) ?? false;
    if (!suppress) {
      // Prefer what the SERVER said went wrong. Endpoints that validate a body return an
      // ErrorResponse { message, field }, and a specific reason ("A fixed capacity must
      // be at least 1.") is worth far more than a generic apology. An explicit per-status
      // override still wins, and the generic line is the last resort.
      opts.flash.error(
        opts.errors?.[status] ?? serverMessage(res.error) ?? "Something went wrong. Please try again.",
      );
    }
  }
  return res;
}

/**
 * Pull a user-safe message out of an ErrorResponse body, when the endpoint sent one.
 * Defensive: the body may be absent, a string, or some other shape entirely.
 */
export function serverMessage(error: unknown): string | undefined {
  // A plain-text body (some generated/middleware error paths don't emit JSON) arrives as
  // a bare string. Surfacing it beats "Something went wrong" — a dropped body is how a
  // failure becomes undiagnosable.
  if (typeof error === "string") return error.trim() ? error.trim() : undefined;
  if (!error || typeof error !== "object") return undefined;
  const msg = (error as { message?: unknown }).message;
  return typeof msg === "string" && msg.trim() ? msg : undefined;
}

/** The field an ErrorResponse blames, when it named one, for inline highlighting. */
export function serverField(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const f = (error as { field?: unknown }).field;
  return typeof f === "string" && f.trim() ? f : undefined;
}
