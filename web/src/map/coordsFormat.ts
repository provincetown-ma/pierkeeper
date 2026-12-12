// Pure coordinate formatting helpers for map pointer readouts and clipboard copy.

export type FormattedPointerCoords = {
  dd: string;
  ddm: string;
  clipboard: string;
};

// Clamp latitude to [-90, 90].
export function normalizeLat(lat: number): number {
  const clamped = Math.max(-90, Math.min(90, lat));
  return clamped === 0 ? 0 : clamped;
}

// Wrap longitude into [-180, 180], keeping +180 for positive antimeridian values.
export function normalizeLng(lng: number): number {
  if (lng >= -180 && lng <= 180) return lng === 0 ? 0 : lng;
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  if (wrapped === -180 && lng > 0) return 180;
  return wrapped === 0 ? 0 : wrapped;
}

function formatAxisDD(value: number): string {
  const rounded = Math.round(value * 1e5) / 1e5;
  return (rounded === 0 ? 0 : rounded).toFixed(5);
}

function formatAxisDDM(value: number, pos: "N" | "E", neg: "S" | "W"): string {
  const totalMilliMin = Math.round(Math.abs(value) * 60000);
  const deg = Math.floor(totalMilliMin / 60000);
  const min = (totalMilliMin % 60000) / 1000;
  const hemi = totalMilliMin === 0 ? pos : value < 0 ? neg : pos;
  return `${deg}° ${min.toFixed(3).padStart(6, "0")}' ${hemi}`;
}

export function formatDecimalDegrees(lat: number, lng: number): string {
  const safeLat = normalizeLat(lat);
  const safeLng = normalizeLng(lng);
  return `${formatAxisDD(safeLat)}, ${formatAxisDD(safeLng)}`;
}

export function formatDegreesDecimalMinutes(lat: number, lng: number): string {
  const safeLat = normalizeLat(lat);
  const safeLng = normalizeLng(lng);
  return `${formatAxisDDM(safeLat, "N", "S")}, ${formatAxisDDM(safeLng, "E", "W")}`;
}

export function formatPointerCoords(lat: number, lng: number): FormattedPointerCoords | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const dd = formatDecimalDegrees(lat, lng);
  const ddm = formatDegreesDecimalMinutes(lat, lng);
  return {
    dd,
    ddm,
    clipboard: `${dd}\n${ddm}`,
  };
}
