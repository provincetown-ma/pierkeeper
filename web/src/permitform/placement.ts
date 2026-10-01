// The placement reason codes the server returns (spatial.ReasonsFor), in plain words.
const REASON_TEXT: Record<string, string> = {
  outside_mooring_field: "outside the mooring fields",
  in_restricted_area: "in a restricted area",
  too_close_to_mooring: "too close to another mooring",
  too_shallow: "too shallow for this boat",
};

export function placementReasons(codes: string[]): string {
  if (codes.length === 0) return "outside the mooring fields";
  return codes.map((c) => REASON_TEXT[c] ?? c.replace(/_/g, " ")).join(", ");
}
