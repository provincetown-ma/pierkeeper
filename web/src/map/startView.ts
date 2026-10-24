// startView decides where every harbor map starts. One rule for every map, so the same harbor
// opens at the same place and zoom on every page.

export type StartView = { center: [number, number]; zoom: number };
export type LngLat = { lng: number; lat: number };

// The fallbacks when the municipality has not saved a start view (the New England coast).
export const DEFAULT_CENTER: [number, number] = [-70.5, 42.3];
export const DEFAULT_ZOOM = 13;
// A map that starts at a point (a chosen mooring, a record's location) is close enough to see it.
export const FOCUS_ZOOM = 15;

type ViewSettings = { centerLng?: number | null; centerLat?: number | null; defaultZoom?: number | null };

// startView: the center is the focus point, else the harbor's center, else DEFAULT_CENTER. The
// zoom is the harbor's defaultZoom, else DEFAULT_ZOOM; with a focus point it is at least
// FOCUS_ZOOM.
export function startView(settings: ViewSettings | null | undefined, focus?: LngLat | null): StartView {
  const zoom = settings?.defaultZoom ?? DEFAULT_ZOOM;
  if (focus) return { center: [focus.lng, focus.lat], zoom: Math.max(zoom, FOCUS_ZOOM) };
  const center: [number, number] =
    settings?.centerLng != null && settings?.centerLat != null ? [settings.centerLng, settings.centerLat] : DEFAULT_CENTER;
  return { center, zoom };
}
