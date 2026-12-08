import { RESERVED } from "../tenant/reserved";

/** Build a URL slug suggestion from a town name, adding the state code if reserved. */
export function suggestTownSlug(name: string, state?: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const st = state?.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") ?? "";
  let slug = base;
  if (!slug || RESERVED.has(slug)) {
    slug = st ? (base ? `${base}-${st}` : st) : base ? `${base}-town` : "town";
  }
  return slug.slice(0, 80).replace(/-+$/g, "");
}
