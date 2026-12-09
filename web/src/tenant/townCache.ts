import type { Tenant } from "@harbor/core";
import type { Me } from "../auth/AuthProvider";
import { clientFor } from "../auth/csrf";

// What the app last read about each town in this page session: the town (GET /tenant) and the
// viewer in it (GET /auth/me). A change of town mounts TenantThemeProvider and AuthProvider again
// (tenant/ContextShell.tsx). With the last answers they draw the new page in the first frame, and
// then read both again. Without them the page was empty until the answers came: it flashed.
// The server still decides every permission; these copies only draw the first frame.
const tenants = new Map<string, Tenant>();
const viewers = new Map<string, Me | null>();
// The identity of the viewers kept. Another identity (sign-in, sign-out) drops every copy.
let identity: string | null = null;

const keyOf = (slug: string | null) => slug ?? "";

export function cachedTenant(slug: string | null): Tenant | null {
  return (slug && tenants.get(slug)) || null;
}

export function rememberTenant(slug: string, tenant: Tenant): void {
  tenants.set(slug, tenant);
}

// cachedViewer gives the viewer last read in a town: undefined when there is none.
export function cachedViewer(slug: string | null): Me | null | undefined {
  return viewers.get(keyOf(slug));
}

export function rememberViewer(slug: string | null, me: Me | null): void {
  const id = me?.id ?? null;
  if (id !== identity) viewers.clear();
  identity = id;
  viewers.set(keyOf(slug), me);
}

// clearCachedViewers drops every cached viewer across contexts (sign-out, impersonation switch).
export function clearCachedViewers(): void {
  viewers.clear();
  identity = null;
}

// preloadTown reads a town and the viewer in it before a move to it (the gentle click on the
// map), so the new page draws in its first frame. It never fails: a read that fails leaves no
// copy, and the providers read again. It waits at most PRELOAD_MAX_MS.
export const PRELOAD_MAX_MS = 2000;
export function preloadTown(slug: string): Promise<void> {
  const c = clientFor(slug);
  const reads = Promise.all([
    cachedTenant(slug)
      ? null
      : c.GET("/tenant").then(({ data }) => {
          if (data) rememberTenant(slug, data);
        }),
    c.GET("/auth/me").then(({ data, response }) => {
      if (response.status === 200 || response.status === 401) rememberViewer(slug, response.status === 200 && data ? (data as Me) : null);
    }),
  ]).then(
    () => {},
    () => {},
  );
  return Promise.race([reads, new Promise<void>((resolve) => setTimeout(resolve, PRELOAD_MAX_MS))]);
}

// townIsCached tells if a move to the town draws at once.
export function townIsCached(slug: string): boolean {
  return tenants.has(slug) && viewers.has(slug);
}

// resetTownCache empties the copies (tests).
export function resetTownCache(): void {
  tenants.clear();
  viewers.clear();
  identity = null;
}
