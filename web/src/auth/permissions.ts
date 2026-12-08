// Permissions an admin may hold on top of the role (the server's catalog: internal/auth/
// permissions.go). /auth/me lists the ones held at this host. A super user holds none without an admin grant.
import type { Me } from "./AuthProvider";

export const PERMISSION_SEND_MESSAGES = "messages.send";
export const PERMISSION_RECORD_SALES = "sales.record";

// isTownAdmin is true for a person with an admin grant in this town or a Superuser inside a
// town (matching server Identity.IsAdminHere).
export function isTownAdmin(me: Me | null | undefined): boolean {
  return !!me && (me.role === "admin" || (me.isPlatformAdmin && me.realm !== "platform"));
}

export function can(me: Me | null | undefined, permission: string): boolean {
  if (!isTownAdmin(me)) return false;
  if (me?.isPlatformAdmin) return true;
  return (me?.permissions ?? []).includes(permission);
}
