import type { MembershipList } from "./AuthProvider";

// landingFor is the page where a person lands after sign-in when the sign-in link names no page
// (no ?next=). It applies ONLY at sign-in: opening "/" never redirects anyone.
//   - a super admin goes to the platform console;
//   - an admin of exactly one town goes to the queue of that town; an admin of two or more
//     towns goes to the list of municipalities (/towns);
//   - a person with activity (a permit or an application) in exactly one town goes to that town;
//   - everyone else goes to the map of the towns at "/".
// Pure, so tested (landing.test.ts).
export function landingFor(ml: MembershipList): string {
  if (ml.isPlatformAdmin) return "/console/municipalities";
  const admin = ml.municipalities.filter((m) => m.role === "admin");
  if (admin.length === 1) return `/${admin[0].slug}/console/permits?tab=queue`;
  if (admin.length >= 2) return "/towns";
  const active = ml.municipalities.filter((m) => m.hasActivity);
  if (active.length === 1) return `/${active[0].slug}`;
  return "/";
}
