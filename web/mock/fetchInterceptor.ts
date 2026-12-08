import { mockStore } from "./store";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "X-Request-Id": "mock-req-1" },
  });
}

function empty(status = 204): Response {
  return new Response(null, { status, headers: { "X-Request-Id": "mock-req-1" } });
}

function parseUrl(input: RequestInfo | URL): URL {
  if (typeof input === "string") return new URL(input, "https://mock.pierkeeper.local");
  if (input instanceof URL) return input;
  return new URL(input.url, "https://mock.pierkeeper.local");
}

function splitApiPath(pathname: string): { slug: string | null; rest: string } | null {
  const m = pathname.match(/^(?:\/([a-z0-9-]+))?\/api\/v1(\/.*)$/);
  if (!m) return null;
  return { slug: m[1] ?? null, rest: m[2] };
}

async function readJsonBody(input: RequestInfo | URL, init?: RequestInit): Promise<Record<string, unknown>> {
  try {
    if (init?.body && typeof init.body === "string") return JSON.parse(init.body) as Record<string, unknown>;
    if (input instanceof Request) return (await input.clone().json()) as Record<string, unknown>;
  } catch {
    // ignore malformed or empty bodies
  }
  return {};
}

let installed = false;

export function installMockFetch() {
  if (installed) return;
  installed = true;

  const NativeRequest = window.Request;
  if (
    NativeRequest &&
    window.location.protocol !== "http:" &&
    window.location.protocol !== "https:"
  ) {
    window.Request = class MockSafeRequest extends NativeRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        const normalized =
          typeof input === "string" && input.startsWith("/")
            ? new URL(input, "https://mock.pierkeeper.local").toString()
            : input;
        super(normalized, init);
      }
    };
  }

  const originalFetch = window.fetch ? window.fetch.bind(window) : null;

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = parseUrl(input);
    const parsed = splitApiPath(url.pathname);
    if (!parsed) {
      return originalFetch
        ? originalFetch(input, init)
        : Promise.reject(new Error("fetch unavailable"));
    }

    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const knownSlug = parsed.slug && mockStore.getAuthority(parsed.slug) ? parsed.slug : null;
    const effectiveSlug = knownSlug ?? mockStore.getActiveSlug();
    const { rest } = parsed;
    const role = mockStore.getRole();

    // Auth & CSRF
    if (rest === "/auth/csrf") return json({ token: "mock-csrf-token" });
    if (rest === "/auth/me") {
      const me = mockStore.getMe(effectiveSlug);
      return me ? json(me) : json({ message: "authentication required" }, 401);
    }
    if (rest === "/auth/memberships") {
      const ml = mockStore.getMemberships();
      return ml ? json(ml) : json({ message: "authentication required" }, 401);
    }
    if (rest === "/auth/logout" && method === "POST") {
      mockStore.setRole("visitor");
      return empty(204);
    }

    // Tenant metadata
    if (rest === "/tenant") {
      const authData = mockStore.getAuthority(effectiveSlug);
      return authData ? json(authData.tenant) : json({ message: "No such authority." }, 404);
    }

    // Platform Superuser routes (/console/*)
    if (
      rest.startsWith("/admin/tenants") ||
      rest.startsWith("/admin/platform/") ||
      rest.startsWith("/admin/compliance/") ||
      rest.startsWith("/admin/tracker/")
    ) {
      if (role === "visitor") return json({ message: "authentication required" }, 401);
      if (role !== "super") return json({ message: "forbidden" }, 403);

      if (rest === "/admin/tenants" && method === "GET") return json(mockStore.listPlatformAuthorities());
      if (rest === "/admin/tenants" && method === "POST") {
        const body = await readJsonBody(input, init);
        const created = mockStore.createPlatformAuthority({
          name: String(body.name ?? "New Authority"),
          slug: String(body.slug ?? "new-authority"),
          primaryColor: String(body.primaryColor ?? "#0369a1"),
        });
        return json(created);
      }
      if (rest === "/admin/platform/people" && method === "GET") {
        const q = url.searchParams.get("q") ?? "";
        const filter = url.searchParams.get("filter") ?? "";
        return json(mockStore.listPlatformPeople(q, filter));
      }
      if (rest === "/admin/compliance/overview" && method === "GET") {
        return json(mockStore.getComplianceOverview());
      }
      if (rest === "/admin/tracker/items" && method === "GET") {
        const q = url.searchParams.get("q") ?? "";
        const status = url.searchParams.get("status") ?? "open";
        return json(mockStore.listTrackerItems(q, status));
      }
      if (rest === "/admin/tracker/email-settings" && method === "GET") {
        return json(mockStore.getTrackerEmailSettings());
      }
      if (rest === "/admin/tracker/email-settings" && method === "PUT") {
        const body = await readJsonBody(input, init);
        return json(mockStore.setTrackerEmailSettings(Boolean(body.emailsEnabled)));
      }
      if (rest === "/admin/tracker/github/status" && method === "GET") {
        return json(mockStore.getGitHubStatus());
      }
      if (rest === "/admin/tracker/github/pull-requests" && method === "GET") {
        return json(mockStore.getGitHubPullRequests());
      }
    }

    // Shared roles
    if (rest === "/admin/roles") return json(mockStore.getRoles());

    // Authority Admin routes (Superuser has standing access in every authority)
    if (rest.startsWith("/admin/")) {
      if (role === "visitor") return json({ message: "authentication required" }, 401);
      if (!mockStore.hasAuthorityAccess(effectiveSlug)) return json({ message: "forbidden" }, 403);
      const authData = mockStore.getAuthority(effectiveSlug);
      if (!authData) return json({ message: "No such authority." }, 404);

      if (rest === "/admin/inventory") return json([]);
      if (rest === "/admin/applications") return json(authData.applications);
      if (rest === "/admin/applications/open-count") {
        return json({ count: authData.meta.openCount });
      }
      const appAction = rest.match(/^\/admin\/applications\/([^/]+)\/(grant|waitlist|reject)$/);
      if (appAction && method === "POST") {
        const [, appId, verb] = appAction;
        const nextStatus = verb === "grant" ? "granted" : verb === "waitlist" ? "waitlisted" : "rejected";
        mockStore.transitionApplication(authData.meta.slug, appId, nextStatus);
        return empty(204);
      }

      if (rest === "/admin/permits") return json(authData.permits);
      if (rest === "/admin/permits/pending-count") return json({ count: 0 });
      if (rest === "/admin/permit-types") return json(authData.permitTypes);
      if (rest === "/admin/waitlist") return json([]);
      if (rest === "/admin/invoices") return json(authData.invoices);
      if (rest === "/admin/gl-codes") {
        return json([
          { id: "33333333-3333-4333-8333-000000000001", code: "4100-MOOR", description: "Moorings", active: true },
          { id: "33333333-3333-4333-8333-000000000002", code: "4200-RACK", description: "Racks", active: true },
        ]);
      }
      if (rest === "/admin/harbor/users" || rest === "/admin/users") {
        const roleFilter = url.searchParams.get("role") ?? "all";
        const filtered = roleFilter === "all" ? authData.users : authData.users.filter((u) => u.role === roleFilter);
        return json(filtered);
      }
      const rolePut = rest.match(/^\/admin\/users\/([^/]+)\/role$/);
      if (rolePut && method === "PUT") {
        const body = await readJsonBody(input, init);
        mockStore.setUserRole(authData.meta.slug, rolePut[1], String(body.role ?? "user"));
        return json({ id: rolePut[1], role: body.role });
      }
      if (rest === "/admin/vessels") return json(authData.vessels);
      if (rest === "/admin/activity") {
        return json({ items: authData.activity, latestRecordedAt: "2026-12-07T22:00:00Z" });
      }
      if (rest === "/admin/activity/counts") {
        return json({ counts: { applications: authData.activity.length } });
      }
      if (rest === "/admin/action-items") return json({ items: [], count: authData.meta.openCount });
      if (rest === "/admin/inbox/count") return json({ count: authData.meta.unreadCount });
    }

    // Customer personal endpoints
    if (rest === "/me/action-items") return json({ items: [], count: role === "visitor" ? 0 : 1 });
    if (rest === "/me/inbox/count") return json({ count: role === "visitor" ? 0 : 1 });
    if (rest === "/me/account") {
      return json({ allowed: false, limitCents: null, unbilledCents: 0, unbilledCount: 0, unpaidCents: 12000, lines: [] });
    }
    if (rest === "/inventory/available") return json([]);

    // Safe fallback so unmodeled GETs in real pages stay clean
    if (method === "GET") return json([]);
    return empty(204);
  };
}
