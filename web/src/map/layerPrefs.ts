import { currentSlug } from "../tenant/context";

// Per-browser persistence of the map's layer-toggle choices, so unchecking e.g. "Mooring
// blocks" survives a refresh. Every town is a path on one host, so localStorage is shared by
// all towns. The key carries the town slug, because each town has its own layers (inventory
// trees, depth). The basemap choice (basemap.ts) stays one key: it is a personal preference.
// Layers default to VISIBLE — only an explicit `false` hides one (an absent key = visible).
const LEGACY_KEY = "harbor.mapLayerVisibility";

// layerPrefsKey is the storage key of one town: "harbor.mapLayerVisibility:<slug>". At the root
// (no town) it is the old key.
export function layerPrefsKey(slug: string | null = currentSlug()): string {
  return slug ? `${LEGACY_KEY}:${slug}` : LEGACY_KEY;
}

export type LayerPrefs = Record<string, boolean>;

function parse(raw: string | null): LayerPrefs {
  const parsed = raw ? JSON.parse(raw) : {};
  return parsed && typeof parsed === "object" ? (parsed as LayerPrefs) : {};
}

// loadLayerPrefs reads the saved visibility map of this town (best-effort; never throws).
// When the town has no saved choices yet, it reads the old key without a town once, so a
// person keeps the choices saved before the key carried the town. The next save writes them
// under the key of the town.
export function loadLayerPrefs(): LayerPrefs {
  try {
    const raw = localStorage.getItem(layerPrefsKey());
    return parse(raw ?? localStorage.getItem(LEGACY_KEY));
  } catch {
    return {};
  }
}

// saveLayerPref persists one group's visibility (best-effort; never throws).
export function saveLayerPref(key: string, visible: boolean): void {
  try {
    const prefs = loadLayerPrefs();
    prefs[key] = visible;
    localStorage.setItem(layerPrefsKey(), JSON.stringify(prefs));
  } catch {
    /* storage unavailable (private mode / quota) — toggling still works in-session */
  }
}

// layerVisible resolves a group's effective visibility: the saved choice, else `fallback`
// (visible unless the group says otherwise).
export function layerVisible(prefs: LayerPrefs, key: string, fallback = true): boolean {
  return typeof prefs[key] === "boolean" ? prefs[key] : fallback;
}
