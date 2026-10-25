import { ADMIN_GROUPS, PLATFORM_GROUP, type AdminSection } from "./navLinks";

export type MenuSection = { heading: AdminSection; destinations: string[] };
export const SECTION_MARKERS: Record<AdminSection, string> = {
  Work: "section:work", Setup: "section:setup", Platform: "section:platform",
};
const catalog = [...ADMIN_GROUPS, PLATFORM_GROUP];
export const originalSection = new Map(catalog.flatMap((group) =>
  group.links.map((link) => [link.to, group.heading] as const)));
const markerSections = new Map(Object.entries(SECTION_MARKERS).map(([section, marker]) => [marker, section as AdminSection]));
export const knownMenuEntry = (value: string) => originalSection.has(value) || markerSections.has(value);

// Legacy flat orders retain each section's link order and the sections' first appearance.
// Missing links append to their original section. Hidden links stay in the stored layout.
export function readMenuLayout(order: string[]): MenuSection[] {
  const result: MenuSection[] = [];
  const seen = new Set<string>();
  let current: MenuSection | undefined;
  const section = (heading: AdminSection) => {
    let found = result.find((group) => group.heading === heading);
    if (!found) { found = { heading, destinations: [] }; result.push(found); }
    return found;
  };
  for (const entry of order) {
    const heading = markerSections.get(entry);
    if (heading) { current = section(heading); continue; }
    const original = originalSection.get(entry);
    if (!original || seen.has(entry)) continue;
    seen.add(entry);
    (current ?? section(original)).destinations.push(entry);
  }
  for (const group of catalog) {
    const target = section(group.heading);
    for (const link of group.links) {
      if (!seen.has(link.to)) { target.destinations.push(link.to); seen.add(link.to); }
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
