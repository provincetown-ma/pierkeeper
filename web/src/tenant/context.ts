import { createContext, useContext } from "react";
import { tenantSlugFromPath } from "./base";

// The context of the app: the root (null) or one town (its slug). It is read from the first
// path segment when the app loads, and again after each move (syncContextFromLocation).
// Every module asks for it at call time. Nothing keeps a copy, so a change of town without a
// page load never leaves a stale town behind (lib/appBase.test.ts guards it).
let current: string | null = typeof window === "undefined" ? null : tenantSlugFromPath(window.location.pathname);
const listeners = new Set<() => void>();

// currentSlug is the town of the current context, or null at the root.
export function currentSlug(): string | null {
  return current;
}

// currentBasePath is "/<slug>" in a town and "" at the root.
export function currentBasePath(): string {
  return current ? `/${current}` : "";
}

// subscribeContext calls `fn` after each change of context. It returns the unsubscribe function.
export function subscribeContext(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// syncContextFromLocation reads the context from the address again and tells the subscribers
// when it changed.
export function syncContextFromLocation(): void {
  const next = tenantSlugFromPath(window.location.pathname);
  if (next === current) return;
  current = next;
  for (const fn of listeners) fn();
}

let shells = 0;

// hasShell reports whether a ContextShell is currently mounted.
export function hasShell(): boolean {
  return shells > 0;
}

// registerShell is called by ContextShell. It returns the function that ends the registration.
// Without a shell (the page tests, a page that has not mounted yet), switchContext falls back
// to a document load.
export function registerShell(): () => void {
  shells++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    shells--;
  };
}

// switchContext moves to `href`, an address of any context ("/gloucester/apply", "/towns"),
// without a document load. It pushes the address (or replaces it with `replace`) and sends
// popstate: ContextShell reads the new context, and React Router reads the new path. A move to
// another context remounts the router under the new base path (ContextShell). This replaces the
// earlier rule "a change of town is a document load" (spec 2026-11-06, decision 4).
export function switchContext(href: string, opts: { replace?: boolean } = {}): void {
  if (shells === 0) {
    if (opts.replace) window.location.replace(href);
    else window.location.assign(href);
    return;
  }
  const leaving = tenantSlugFromPath(href.split(/[?#]/)[0]) !== current;
  if (opts.replace) window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
  syncContextFromLocation();
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  if (leaving) window.scrollTo(0, 0);
}

// contextHref is the address of `path` (an app path such as "/apply") in a context.
export function contextHref(slug: string | null, path = "/"): string {
  return slug ? `/${slug}${path}` : path;
}

const aliasToCanonical = new Map<string, string>();

// rewritePathSlug replaces the leading `fromSlug` segment in `href` with `toSlug`, keeping the
// sub-path, query string, and hash.
export function rewritePathSlug(href: string, fromSlug: string, toSlug: string): string {
  if (!fromSlug || !toSlug || fromSlug === toSlug) return href;
  const qIdx = href.search(/[?#]/);
  const path = qIdx >= 0 ? href.slice(0, qIdx) : href;
  const tail = qIdx >= 0 ? href.slice(qIdx) : "";
  const prefix = `/${fromSlug}`;
  if (path === prefix) return `/${toSlug}${tail}`;
  if (path.startsWith(`${prefix}/`)) return `/${toSlug}${path.slice(prefix.length)}${tail}`;
  return href;
}

// rememberCanonicalSlug records that `aliasSlug` resolves to `canonicalSlug` in this session.
export function rememberCanonicalSlug(aliasSlug: string, canonicalSlug: string): void {
  if (!aliasSlug || !canonicalSlug || aliasSlug === canonicalSlug) return;
  aliasToCanonical.set(aliasSlug, canonicalSlug);
}

// canonicalHref rewrites `href` to the canonical slug when its town is a known alias.
export function canonicalHref(href: string): string {
  const path = href.split(/[?#]/)[0];
  const slug = tenantSlugFromPath(path);
  if (!slug) return href;
  const canonical = aliasToCanonical.get(slug);
  return canonical ? rewritePathSlug(href, slug, canonical) : href;
}

// resetCanonicalSlugs clears the session alias map (tests).
export function resetCanonicalSlugs(): void {
  aliasToCanonical.clear();
}

// syncCanonicalSlug records an alias and replaces the browser URL when the page is on `fromSlug`.
export function syncCanonicalSlug(fromSlug: string, canonicalSlug: string): boolean {
  if (!fromSlug || !canonicalSlug || fromSlug === canonicalSlug) return false;
  rememberCanonicalSlug(fromSlug, canonicalSlug);
  if (typeof window === "undefined") return false;
  if (tenantSlugFromPath(window.location.pathname) !== fromSlug) return false;
  const currentHref = window.location.pathname + window.location.search + window.location.hash;
  const nextHref = rewritePathSlug(currentHref, fromSlug, canonicalSlug);
  if (nextHref === currentHref) return false;
  if (shells === 0) {
    window.history.replaceState(null, "", nextHref);
    syncContextFromLocation();
  } else {
    switchContext(nextHref, { replace: true });
  }
  return true;
}

// The context of the router that renders a component. ContextShell provides it. Without a
// shell (the page tests), it is the store's value.
export const ContextSlugCtx = createContext<string | null | undefined>(undefined);
export function useContextSlug(): string | null {
  const v = useContext(ContextSlugCtx);
  return v === undefined ? currentSlug() : v;
}
