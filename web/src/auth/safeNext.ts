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
export function goNext(nav: NavigateFunction, next: string, opts?: { replace?: boolean }): void {
  if (leavesRootRouter(next)) window.location.assign(next);
  else nav(next, opts);
}
