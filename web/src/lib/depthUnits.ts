// Depth display units. Everything is stored/computed in METERS server-side (the survey, the
// too-shallow check, depthRange, the safety margin); the display unit is a **per-municipality
// setting** the HM controls (`harbor_settings.depth_unit`, feet by default), delivered on
// `/map` as `settings.depthUnit`. These are pure converters; components read the unit off the
// map settings (`depthUnitOf`) — no per-browser state.

export type DepthUnit = "ft" | "m";

const M_TO_FT = 3.28084;

// depthUnitOf coerces a settings value to a valid unit, defaulting to feet.
export function depthUnitOf(u: string | null | undefined): DepthUnit {
  return u === "m" ? "m" : "ft";
}

// metersToUnit / unitToMeters convert a depth between meters (canonical) and the display unit.
export function metersToUnit(m: number, u: DepthUnit): number {
  return u === "ft" ? m * M_TO_FT : m;
}
export function unitToMeters(v: number, u: DepthUnit): number {
  return u === "ft" ? v / M_TO_FT : v;
}

// formatDepth renders a meters value in the unit, e.g. "4.9 ft" / "1.5 m".
export function formatDepth(m: number, u: DepthUnit, digits = 1): string {
  return `${metersToUnit(m, u).toFixed(digits)} ${u}`;
}

// formatOffsetDistance renders a horizontal offset in the town's unit (with meters when feet).
export function formatOffsetDistance(distanceM: number, u: DepthUnit): string {
  if (!Number.isFinite(distanceM)) return "—";
  if (u === "ft") {
    return `${metersToUnit(distanceM, "ft").toFixed(1)} ft (${distanceM.toFixed(1)} m)`;
  }
  return `${distanceM.toFixed(1)} m`;
}
