// Permissions an admin may hold on top of the role (the server's catalog: internal/auth/
// permissions.go). /auth/me lists the ones held at this host; a super-admin holds them all.
import type { Me } from "./AuthProvider";

export const PERMISSION_SEND_MESSAGES = "messages.send";
export const PERMISSION_RECORD_SALES = "sales.record";

export function can(me: Me | null | undefined, permission: string): boolean {
  if (!me) return false;
  return me.isPlatformAdmin || (me.role === "admin" && (me.permissions ?? []).includes(permission));
}
