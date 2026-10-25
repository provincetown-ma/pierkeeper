import type { components } from "@harbor/core";

// The browser error reporter. It sends each unhandled error (an "error" event or an
// unhandled promise rejection) to POST /api/v1/client-errors, where the server writes one
// log line and counts it toward the browser-error alert. A report carries the X-Request-Id
// of the last API response that failed, so it joins the server log.
//
// Rules: the same message at most once in 10 seconds; at most 10 reports per page load; it
// never throws; it never reports its own failures; it is off in tests unless a test turns
// it on (`installErrorReporter({ enabled: true })`).

type ClientErrorReport = components["schemas"]["ClientErrorReport"];

const ENDPOINT = "/api/v1/client-errors";
const DEDUPE_MS = 10_000;
const MAX_PER_PAGE = 10;

let lastRequestId: string | undefined;
let sent = 0;
let recent = new Map<string, number>();
let enabled = false;
let reporting = false;
let now: () => number = () => Date.now();

/** The API client calls this with the X-Request-Id of each failed response. */
export function noteFailedRequestId(id: string | null | undefined) {
  if (id) lastRequestId = id;
}

/** The last X-Request-Id of a failed API response (tests). */
export function lastFailedRequestId(): string | undefined {
  return lastRequestId;
}

function cut(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) : s;
}

function describe(error: unknown, fallback?: string): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message || error.name || "Error", stack: error.stack };
  }
  if (typeof error === "string" && error) return { message: error };
  if (fallback) return { message: fallback };
  try {
    return { message: JSON.stringify(error) ?? String(error) };
  } catch {
    return { message: String(error) };
  }
}

/**
 * Report one error. Returns true when a report was sent. It never throws: a failure to
 * report is dropped, never reported again.
 */
export function reportError(error: unknown, extra?: { fallbackMessage?: string; componentStack?: string }): boolean {
  if (!enabled || reporting) return false;
  reporting = true;
  try {
    const { message, stack } = describe(error, extra?.fallbackMessage);
    const t = now();
    for (const [m, at] of recent) if (t - at >= DEDUPE_MS) recent.delete(m);
    if (recent.has(message) || sent >= MAX_PER_PAGE) return false;
    recent.set(message, t);
    sent++;
    const fullStack = [stack, extra?.componentStack].filter(Boolean).join("\n");
    const report: ClientErrorReport = {
      message: cut(message, 500),
      page: cut(window.location.pathname || "/", 300),
      release: cut(import.meta.env.VITE_RELEASE || "dev", 64),
    };
    if (fullStack) report.stack = cut(fullStack, 4000);
    if (lastRequestId) report.requestId = cut(lastRequestId, 100);
    if (typeof navigator !== "undefined" && navigator.userAgent) report.userAgent = cut(navigator.userAgent, 300);
    void fetch(new URL(ENDPOINT, window.location.origin).toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report),
      keepalive: true,
    }).catch(() => {});
    return true;
  } catch {
    return false;
  } finally {
    reporting = false;
  }
}

function onError(e: ErrorEvent) {
  reportError(e.error, { fallbackMessage: e.message });
}

function onRejection(e: PromiseRejectionEvent) {
  reportError(e.reason, { fallbackMessage: "Unhandled promise rejection" });
}

/**
 * Install the reporter once (main.tsx). Off in tests unless `enabled` is set. Returns the
 * uninstall function.
 */
export function installErrorReporter(opts?: { enabled?: boolean; now?: () => number }): () => void {
  enabled = opts?.enabled ?? import.meta.env.MODE !== "test";
  if (opts?.now) now = opts.now;
  if (!enabled) return () => {};
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    enabled = false;
  };
}

/** Forget every report and the last request id (tests). */
export function resetErrorReporter() {
  sent = 0;
  recent = new Map();
  lastRequestId = undefined;
  enabled = false;
  now = () => Date.now();
}
