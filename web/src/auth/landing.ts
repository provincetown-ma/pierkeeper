import type { MembershipList } from "./AuthProvider";

// landingFor returns the destination after sign-in when the link sets no next path.
//   - A Superuser goes to /console/authorities.
//   - An Admin of one Authority goes to that town's review queue.
//   - An Admin of two or more Authorities goes to the root chart at "/".
//   - A Customer with activity in one Authority goes to that town.
//   - Every other person goes to "/".
export function landingFor(ml: MembershipList): string {
  if (ml.isPlatformAdmin) return "/console/authorities";
  const admin = ml.municipalities.filter((m) => m.role === "admin");
  if (admin.length === 1) return `/${admin[0].slug}/console/permits?tab=queue`;
  if (admin.length >= 2) return "/";
  const active = ml.municipalities.filter((m) => m.hasActivity);
  if (active.length === 1) return `/${active[0].slug}`;
  return "/";
}
