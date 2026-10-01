// Per-browser persistence of the map's layer-toggle choices, so unchecking e.g. "Mooring
// blocks" survives a refresh. localStorage is per-origin and each tenant is its own
// subdomain, so a single key is naturally scoped per municipality. Layers default to
// VISIBLE — only an explicit `false` hides one (an absent key = visible).
const KEY = "harbor.mapLayerVisibility";

export type LayerPrefs = Record<string, boolean>;

// loadLayerPrefs reads the saved visibility map (best-effort; never throws).
export function loadLayerPrefs(): LayerPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as LayerPrefs) : {};
  } catch {
    return {};
  }
}

// saveLayerPref persists one group's visibility (best-effort; never throws).
export function saveLayerPref(key: string, visible: boolean): void {
  try {
    const prefs = loadLayerPrefs();
    prefs[key] = visible;
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable (private mode / quota) — toggling still works in-session */
  }
}

// layerVisible resolves a group's effective visibility: the saved choice, else `fallback`
// (visible unless the group says otherwise).
export function layerVisible(prefs: LayerPrefs, key: string, fallback = true): boolean {
  return typeof prefs[key] === "boolean" ? prefs[key] : fallback;
}
