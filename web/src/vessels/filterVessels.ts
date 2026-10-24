import type { components } from "@harbor/core";

type AdminVessel = components["schemas"]["AdminVessel"];

/** Case-insensitive match over the boat, its type, the owner, and the registration values. */
export function filterVessels(vessels: AdminVessel[], q: string): AdminVessel[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return vessels;
  return vessels.filter((v) => {
    const fv = (v.fieldValues ?? {}) as Record<string, unknown>;
    const hay = [v.name, v.typeName, v.ownerName ?? "", v.ownerEmail || "Owner unknown", fv.registration_number, fv.town_permit_number]
      .filter((s): s is string => typeof s === "string")
      .join(" ")
      .toLowerCase();
    return hay.includes(needle);
  });
}
