export type GraticuleBounds = {
  west: number;
  south: number;
  east: number;
  north: number;
};

const DEFAULT_BOUNDS: GraticuleBounds = {
  west: -74.5,
  south: 40.5,
  east: -66.5,
  north: 47.6,
};

const DEFAULT_ZOOM = 6;
const MAX_LAT = 85;
const MAX_LINES_PER_AXIS = 120;
// Step sizes in arcminutes: 5', 15', 1 deg, 5 deg, 10 deg, 15 deg, 30 deg.
const COARSE_STEPS_MIN = [60, 300, 600, 900, 1800] as const;

function baseStepMinutes(zoom: number): number {
  if (zoom >= 12) return 5;
  if (zoom >= 9) return 15;
  return 60;
}

function fitStepMinutes(spanDeg: number, initialStepMin: number): number {
  const spanMin = spanDeg * 60;
  if (spanMin / initialStepMin <= MAX_LINES_PER_AXIS) {
    return initialStepMin;
  }
  for (const stepMin of COARSE_STEPS_MIN) {
    if (stepMin > initialStepMin && spanMin / stepMin <= MAX_LINES_PER_AXIS) {
      return stepMin;
    }
  }
  return COARSE_STEPS_MIN[COARSE_STEPS_MIN.length - 1];
}

function formatCoordinateLabel(totalMinutes: number, posHemi: string, negHemi: string): string {
  const rounded = Math.round(totalMinutes);
  if (rounded === 0) return "0°";
  const hemi = rounded > 0 ? posHemi : negHemi;
  const absMin = Math.abs(rounded);
  const degrees = Math.floor(absMin / 60);
  const minutes = absMin % 60;
  if (minutes === 0) {
    return `${degrees}°${hemi}`;
  }
  return `${degrees}°${String(minutes).padStart(2, "0")}′${hemi}`;
}

function clampBounds(raw: GraticuleBounds): GraticuleBounds | null {
  if (
    !Number.isFinite(raw.west) ||
    !Number.isFinite(raw.south) ||
    !Number.isFinite(raw.east) ||
    !Number.isFinite(raw.north)
  ) {
    return null;
  }
  let west = raw.west;
  let east = raw.east;
  if (east - west > 360) {
    west = -180;
    east = 180;
  }
  const south = Math.max(-MAX_LAT, Math.min(MAX_LAT, raw.south));
  const north = Math.max(-MAX_LAT, Math.min(MAX_LAT, raw.north));
  if (west >= east || south >= north) {
    return null;
  }
  return { west, south, east, north };
}

/**
 * Build GeoJSON meridian lines, parallel lines, and degree labels for the given map bounds and zoom.
 */
export function buildGraticule(
  bounds: GraticuleBounds = DEFAULT_BOUNDS,
  zoom: number = DEFAULT_ZOOM,
): GeoJSON.FeatureCollection {
  const box = clampBounds(bounds);
  if (!box) {
    return { type: "FeatureCollection", features: [] };
  }

  const effectiveZoom = Number.isFinite(zoom) ? zoom : DEFAULT_ZOOM;
  const initialStep = baseStepMinutes(effectiveZoom);
  const lonStepMin = fitStepMinutes(box.east - box.west, initialStep);
  const latStepMin = fitStepMinutes(box.north - box.south, initialStep);
  const stepMin = Math.max(lonStepMin, latStepMin);

  const features: GeoJSON.Feature[] = [];
  const labelLat = box.south + (box.north - box.south) * 0.05;
  const labelLon = box.east - (box.east - box.west) * 0.05;

  const firstLonIdx = Math.ceil((box.west * 60) / stepMin);
  const lastLonIdx = Math.floor((box.east * 60) / stepMin);
  for (let idx = firstLonIdx; idx <= lastLonIdx; idx++) {
    const minutes = idx * stepMin;
    const lon = minutes / 60;
    features.push({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [lon, box.south],
          [lon, box.north],
        ],
      },
      properties: { kind: "line", axis: "meridian" },
    });
    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [lon, labelLat],
      },
      properties: {
        kind: "label",
        axis: "meridian",
        label: formatCoordinateLabel(minutes, "E", "W"),
      },
    });
  }

  const firstLatIdx = Math.ceil((box.south * 60) / stepMin);
  const lastLatIdx = Math.floor((box.north * 60) / stepMin);
  for (let idx = firstLatIdx; idx <= lastLatIdx; idx++) {
    const minutes = idx * stepMin;
    const lat = minutes / 60;
    features.push({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [box.west, lat],
          [box.east, lat],
        ],
      },
      properties: { kind: "line", axis: "parallel" },
    });
    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [labelLon, lat],
      },
      properties: {
        kind: "label",
        axis: "parallel",
        label: formatCoordinateLabel(minutes, "N", "S"),
      },
    });
  }

  return { type: "FeatureCollection", features };
}
