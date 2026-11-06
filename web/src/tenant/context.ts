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

// contextHref is the address of `path` (an app path such as "/apply") in a context.
export function contextHref(slug: string | null, path = "/"): string {
  return slug ? `/${slug}${path}` : path;
}

// The context of the router that renders a component. A shell above the router can provide it.
// Without one (the app today, and the page tests), it is the store's value.
export const ContextSlugCtx = createContext<string | null | undefined>(undefined);
export function useContextSlug(): string | null {
  const v = useContext(ContextSlugCtx);
  return v === undefined ? currentSlug() : v;
}
