import { ADMIN_GROUPS, COMPLIANCE_GROUP, PLATFORM_GROUP, TRACKER_GROUP, inventoryMenuEntry, menuDestination, type AdminNavGroup, type AdminSection } from "./navLinks";

export type MenuSection = { heading: AdminSection; destinations: string[] };
export const SECTION_MARKERS: Record<AdminSection, string> = {
  "Helm Station": "section:work", "Manifest": "section:cargo", "Engine Room": "section:setup", Platform: "section:platform", Compliance: "section:compliance", Tracker: "section:tracker",
};
const catalog = [...ADMIN_GROUPS, PLATFORM_GROUP, COMPLIANCE_GROUP, TRACKER_GROUP];
const staticSections = new Map(catalog.flatMap((group) =>
  group.links.map((link) => [menuDestination(link), group.heading] as const)));
const markerSections = new Map(Object.entries(SECTION_MARKERS).map(([section, marker]) => [marker, section as AdminSection]));
export function normalizeMenuEntry(value: string): string {
  const entry = value.startsWith("/admin/") ? `/console/${value.slice("/admin/".length)}` : value;
  return entry === "/console/municipalities" ? "/console/authorities" : entry;
}

export const knownMenuEntry = (value: string) => {
  const entry = normalizeMenuEntry(value);
  return staticSections.has(entry) || inventoryMenuEntry(entry) || markerSections.has(entry);
};

export const originalSection = (value: string): AdminSection | undefined => {
  const entry = normalizeMenuEntry(value);
  return inventoryMenuEntry(entry) ? "Manifest" : staticSections.get(entry);
};

// Legacy flat orders retain each section's link order and the sections' first appearance.
// Missing links append to their original section. Hidden links stay in the stored layout.
export function readMenuLayout(order: string[], groups: AdminNavGroup[] = catalog, municipality?: string): MenuSection[] {
  const result: MenuSection[] = [];
  const seen = new Set<string>();
  let current: MenuSection | undefined;
  const section = (heading: AdminSection, missing = false) => {
    let found = result.find((group) => group.heading === heading);
    if (!found) {
      found = { heading, destinations: [] };
      const helm = result.findIndex((group) => group.heading === "Helm Station");
      if (missing && heading === "Manifest" && helm >= 0) result.splice(helm + 1, 0, found);
      else result.push(found);
    }
    return found;
  };
  for (const rawEntry of order) {
    const entry = normalizeMenuEntry(rawEntry);
    const heading = markerSections.get(entry);
    if (heading) { current = section(heading); continue; }
    // Other municipalities' entries stay hidden but retain their section placement.
    if (municipality && entry.startsWith(`inventory:${municipality}:`) &&
        !groups.some((group) => group.links.some((link) => menuDestination(link) === entry))) continue;
    const original = originalSection(entry);
    if (!original || seen.has(entry)) continue;
    seen.add(entry);
    (current ?? section(original)).destinations.push(entry);
  }
  for (const group of groups) {
    const target = section(group.heading, true);
    for (const link of group.links) {
      if (!seen.has(menuDestination(link))) { target.destinations.push(menuDestination(link)); seen.add(menuDestination(link)); }
    }
  }
  return result;
}

export function writeMenuLayout(layout: MenuSection[]) {
  return layout.flatMap((group) => [SECTION_MARKERS[group.heading], ...group.destinations]);
}

export function moveMenuSection(layout: MenuSection[], source: AdminSection, target: AdminSection) {
  const from = layout.findIndex((group) => group.heading === source);
  const to = layout.findIndex((group) => group.heading === target);
  if (from < 0 || to < 0 || from === to) return layout;
  const next = [...layout];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function moveMenuLink(layout: MenuSection[], destination: string, target: AdminSection, index: number) {
  const next = layout.map((group) => ({ ...group, destinations: [...group.destinations] }));
  const source = next.find((group) => group.destinations.includes(destination));
  const into = next.find((group) => group.heading === target);
  if (!source || !into) return layout;
  source.destinations.splice(source.destinations.indexOf(destination), 1);
  into.destinations.splice(Math.max(0, Math.min(index, into.destinations.length)), 0, destination);
  return next;
}
