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
 * @param opts.onError  - Called with (status, data) on error. Return true to SUPPRESS
 *                        the flash (used when the status maps to an inline field error).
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
    const suppress = opts.onError?.(status, res.data) ?? false;
    if (!suppress) {
      opts.flash.error(
        opts.errors?.[status] ?? "Something went wrong. Please try again.",
      );
    }
  }
  return res;
}
