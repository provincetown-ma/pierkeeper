// Permissions an admin may hold on top of the role (the server's catalog: internal/auth/
// permissions.go). /auth/me lists the ones held at this host. A super user holds none without an admin grant.
import type { Me } from "./AuthProvider";

export const PERMISSION_SEND_MESSAGES = "messages.send";
export const PERMISSION_RECORD_SALES = "sales.record";

// isTownAdmin is true only for a person with an admin grant in this town. A platform super user
// has none unless a grant exists: the role is the only source (the server decides the same way).
export function isTownAdmin(me: Me | null | undefined): boolean {
  return !!me && me.role === "admin";
}

export function can(me: Me | null | undefined, permission: string): boolean {
  return isTownAdmin(me) && (me?.permissions ?? []).includes(permission);
}
