import type { NavigateFunction } from "react-router";
import { tenantSlugFromPath } from "../tenant/base";

// safeNext accepts only a same-app relative path (starts with a single "/"), guarding
// against open redirects and protocol-relative ("//evil.com") targets; anything else →
// home. Shared by Login and Register so a post-auth detour (e.g. ?next=/invoices/x)
// survives either door.
export function safeNext(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
}

// leavesRootRouter is true when `next` names a town. A town path is outside the base path
// of the root router.
export function leavesRootRouter(next: string): boolean {
  return tenantSlugFromPath(next) !== null;
}

// goNext sends the person to `next` after sign-in. A town path is a document load, so the
// app mounts again under the base path of the town. A root page is a client navigation.
// With `replace`, the page that sent the person (a used set-password link) leaves the history.
export function goNext(nav: NavigateFunction, next: string, opts?: { replace?: boolean }): void {
  if (leavesRootRouter(next)) {
    if (opts?.replace) window.location.replace(next);
    else window.location.assign(next);
  } else nav(next, opts);
}

// rootAuthHref is the root sign-in page that a town sends its visitor to. The query stays, so a
// set-password link keeps its token. A `next` without a town is a page of this town, so it
// gets the base path of the town. A missing or unsafe `next` becomes the root of the town.
export function rootAuthHref(page: string, search: string, basePath: string): string {
  const q = new URLSearchParams(search);
  const next = q.get("next");
  if (!next || safeNext(next) !== next) q.set("next", basePath + "/");
  else if (!leavesRootRouter(next)) q.set("next", basePath + next);
  return `/${page}?${q.toString()}`;
}

// authPageHref is the root sign-in page ("login" or "register") with `next`. A town's top bar
// uses it in a plain anchor, so the visitor comes back to the page that they were on. The
// guards build the same shape (guards.tsx, loginRedirect).
export function authPageHref(page: "login" | "register", next: string): string {
  return `/${page}?next=${encodeURIComponent(next)}`;
}
