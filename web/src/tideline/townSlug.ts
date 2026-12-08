import { RESERVED } from "../tenant/reserved";

/** Return the server's suggested slug when present, or build a town-state fallback slug. */
export function suggestTownSlug(name: string, state?: string, suggestedSlug?: string): string {
  const serverSlug = suggestedSlug?.trim().toLowerCase();
  if (serverSlug) {
    return serverSlug;
  }
  const base = name
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const st = state?.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") ?? "";
  let slug = base && st ? `${base}-${st}` : base || st || "town";
  if (slug.length > 80) {
    if (base && st && st.length + 1 < 80) {
      const prefix = base.slice(0, 80 - 1 - st.length).replace(/-+$/g, "");
      slug = prefix ? `${prefix}-${st}` : st;
    } else {
      slug = slug.slice(0, 80).replace(/-+$/g, "");
    }
  }
  if (RESERVED.has(slug)) {
    slug = st ? `${slug}-${st}` : `${slug}-town`;
    slug = slug.slice(0, 80).replace(/-+$/g, "");
  }
  return slug;
}
