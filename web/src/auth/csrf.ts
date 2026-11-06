import { createApiClient } from "@harbor/core";
import { getPurchaseToken, tokenRoute } from "./purchaseToken";
import { noteFailedRequestId } from "../lib/errorReporter";
import { basePath, SLUG } from "../tenant/base";

// Single shared API client. The backend requires an X-CSRF-Token header (matching
// the session's token, obtained from GET /auth/csrf) on all unsafe methods. The base carries
// the town ("/provincetown/api/v1"); at the root it is "/api/v1".
export const api = createApiClient(`${basePath}/api/v1`);

let csrfToken: string | null = null;

async function ensureCsrf(): Promise<string> {
  if (csrfToken) return csrfToken;
  const { data } = await api.GET("/auth/csrf");
  csrfToken = data?.token ?? "";
  return csrfToken;
}

// Call after logout (the session — and its CSRF token — is gone).
export function resetCsrf() {
  csrfToken = null;
}

// Exposes the session's CSRF token for requests the openapi-fetch client can't model
// (e.g. multipart FormData uploads, which must be sent via plain fetch). Fetches/caches
// it the same way the client's onRequest middleware does.
export function csrfToken_(): Promise<string> {
  return ensureCsrf();
}

// ── Signed-out detection ──────────────────────────────────────────────────────
// The signed-in state is read once, when the app loads. If the server session ends while
// the tab stays open (a sign-out elsewhere, the idle timeout), nothing would tell the app
// until a save failed. So every 401 from the API, other than from the endpoints where a 401
// is a normal answer, is reported here; AuthProvider listens and signs the app out, and the
// guards redirect to /login at once.
const EXPECTED_401 = ["/auth/me", "/auth/login", "/auth/csrf"];

const unauthorizedListeners = new Set<() => void>();

/** Register a listener for "the session is gone". Returns the unsubscribe function. */
export function onUnauthorized(fn: () => void): () => void {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
}

/** Report a 401 from a request made outside the shared client (a multipart upload). */
export function signalUnauthorized(path: string) {
  if (EXPECTED_401.some((p) => path.endsWith(p))) return;
  // A guest paying with a purchase token has no session to lose: an expired token answers
  // 401 on purpose, and the page says "This purchase expired", not "signed out".
  if (getPurchaseToken() && tokenRoute(path)) return;
  for (const fn of unauthorizedListeners) fn();
}

const middleware: Parameters<typeof api.use>[0] = {
  async onRequest({ request }) {
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      request.headers.set("X-CSRF-Token", await ensureCsrf());
    }
    const held = getPurchaseToken();
    if (held && tokenRoute(new URL(request.url).pathname)) {
      request.headers.set("X-Purchase-Token", held.token);
    }
    return request;
  },
  onResponse({ request, response }) {
    // A browser error report quotes the last failed request, so it joins the server log.
    if (!response.ok) noteFailedRequestId(response.headers.get("X-Request-Id"));
    if (response.status === 401) signalUnauthorized(new URL(request.url).pathname);
    if (response.ok && !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
        new URL(request.url).pathname.startsWith(`${basePath}/api/v1/admin/inventory`)) {
      window.dispatchEvent(new Event("inventory-updated"));
    }
    return response;
  },
};
api.use(middleware);

// apiFor returns the API client for one town, with the same CSRF middleware as `api`. The
// root sign-in page uses it for the test sign-in picker when `next` names a town. The picker
// then lists the accounts of that town, and the server audits the selection against that
// town. One session cookie covers the root and every town, so the cached CSRF token above is
// valid for each client.
const perTown = new Map<string, ReturnType<typeof createApiClient>>();
export function apiFor(town: string | null) {
  if (!town || !SLUG.test(town)) return api;
  let c = perTown.get(town);
  if (!c) {
    c = createApiClient(`/${town}/api/v1`);
    c.use(middleware);
    perTown.set(town, c);
  }
  return c;
}
