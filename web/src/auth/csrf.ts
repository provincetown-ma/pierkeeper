import { createApiClient } from "@harbor/core";

// Single shared API client. The backend requires an X-CSRF-Token header (matching
// the session's token, obtained from GET /auth/csrf) on all unsafe methods.
export const api = createApiClient("/api/v1");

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

api.use({
  async onRequest({ request }) {
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      request.headers.set("X-CSRF-Token", await ensureCsrf());
    }
    return request;
  },
});
