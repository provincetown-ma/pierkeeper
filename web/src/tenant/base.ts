import { RESERVED } from "./reserved";

// The slug rule and the longest slug, the same as the server's (backend/internal/slug/slug.go
// and maxSlugLen in backend/internal/tenancy/resolver.go). reserved.test.ts keeps them equal.
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_SLUG_LEN = 80;

// tenantSlugFromPath reads the town from the first path segment: "/provincetown/apply" →
// "provincetown". Null at the root, on a reserved page, or when the segment is not a slug.
// The server resolves the same segment (backend/internal/tenancy/resolver.go).
export function tenantSlugFromPath(pathname: string): string | null {
  const seg = pathname.split("/")[1] ?? "";
  if (!seg || seg.length > MAX_SLUG_LEN || RESERVED.has(seg) || !SLUG.test(seg)) return null;
  return seg;
}

// basePathFor is "" at the root and "/<slug>" in a town.
export function basePathFor(pathname: string): string {
  const slug = tenantSlugFromPath(pathname);
  return slug ? `/${slug}` : "";
}

// The town of THIS page, read once when the app loads. The router's base path and the API
// client's base are built from it, so a change of town is a document load, never a client
// navigation.
export const tenantSlug: string | null = typeof window === "undefined" ? null : tenantSlugFromPath(window.location.pathname);
export const basePath: string = tenantSlug ? `/${tenantSlug}` : "";
