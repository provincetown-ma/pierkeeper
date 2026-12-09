package spatial

import (
	"encoding/json"
	"math"
	"strconv"
)

// feetToMeters is the international-foot conversion (exact).
const feetToMeters = 0.3048

// DraftMetersFromFieldValues reads a vessel's "draft_ft" out of its field_values jsonb and
// returns it in METERS (draft_ft × 0.3048). The value is stored keyed by field_key (the
// vessel form keys by field_key, not a UUID). draft_ft may arrive as a JSON number, a
// json.Number, or a string. Absent / 0 / negative / unparseable → 0 (no draft check),
// which keeps the draft term off for vessels that never recorded a draft. This is the
// server source of truth for the draft used in the too-shallow placement check.
func DraftMetersFromFieldValues(fv []byte) float64 {
	if len(fv) == 0 {
		return 0
	}
	var m map[string]any
	if err := json.Unmarshal(fv, &m); err != nil {
		return 0
	}
	ft := coerceFloat(m["draft_ft"])
	if ft <= 0 {
		return 0
	}
	return ft * feetToMeters
}

// DraftFeetFromFieldValues reads a vessel's "draft_ft" out of its field_values jsonb in
// FEET (the unit the application snapshots, mirroring vessel_loa_ft). Absent / 0 /
// negative / unparseable → 0. Use DraftMetersFromFieldValues for the placement check.
func DraftFeetFromFieldValues(fv []byte) float64 {
	if len(fv) == 0 {
		return 0
	}
	var m map[string]any
	if err := json.Unmarshal(fv, &m); err != nil {
		return 0
	}
	if ft := coerceFloat(m["draft_ft"]); ft > 0 {
		return ft
	}
	return 0
}

// coerceFloat best-effort-coerces a decoded JSON value (number, json.Number, or numeric
// string) to a float64; anything else → 0.
func coerceFloat(v any) float64 {
	switch t := v.(type) {
	case float64:
		return t
	case json.Number:
		f, err := t.Float64()
		if err != nil {
			return 0
		}
		return f
	case string:
		f, err := strconv.ParseFloat(t, 64)
		if err != nil {
			return 0
		}
		return f
	default:
		return 0
	}
}

// DefaultSwingAllowanceM is the fallback per-harbor rode/chain swing allowance (meters)
// used when a tenant has no harbor_settings row yet. R = LOA_m + allowance.
const DefaultSwingAllowanceM = 5.0

// MaxVesselLoaFt is the upper bound for a vessel length (ft) accepted by placement checks.
const MaxVesselLoaFt = 1000.0

// MaxVesselDraftFt is the upper bound for a vessel draft override (ft) accepted by placement checks.
const MaxVesselDraftFt = 100.0

// MaxReservedRadiusM is the upper bound for a candidate swing radius override (m) accepted by placement checks.
const MaxReservedRadiusM = 1000.0

// Default draft estimate parameters when no linked vessel draft or explicit draft override exists:
// draft_ft = clamp(loaFt * 0.15, 1.5, 12.0).
const (
	DefaultDraftLoaRatio = 0.15
	MinDefaultDraftFt    = 1.5
	MaxDefaultDraftFt    = 12.0
)

// DefaultDraftFtFromLoaFt estimates vessel draft (ft) from target LOA (ft) when neither a
// linked vessel draft nor an explicit draft override is supplied: 15% of LOA, clamped to
// [1.5, 12.0] ft (0 when loaFt <= 0 or non-finite).
func DefaultDraftFtFromLoaFt(loaFt float64) float64 {
	if math.IsNaN(loaFt) || math.IsInf(loaFt, 0) || loaFt <= 0 {
		return 0
	}
	d := loaFt * DefaultDraftLoaRatio
	if d < MinDefaultDraftFt {
		return MinDefaultDraftFt
	}
	if d > MaxDefaultDraftFt {
		return MaxDefaultDraftFt
	}
	return d
}

// DefaultDraftMetersFromLoaFt returns DefaultDraftFtFromLoaFt converted to meters.
func DefaultDraftMetersFromLoaFt(loaFt float64) float64 {
	return DefaultDraftFtFromLoaFt(loaFt) * feetToMeters
}

// DefaultDepthSafetyMarginM is the fallback under-keel safety clearance (meters) used when
// a tenant has no harbor_settings row yet (mirrors the harbor_settings column default). A
// placement is too shallow iff draft + this margin exceeds the conservative low-water depth.
const DefaultDepthSafetyMarginM = 0.5

// DefaultDepthUnit is the fallback depth DISPLAY unit (feet) when a tenant has no
// harbor_settings row yet (mirrors the harbor_settings column default). Display-only.
const DefaultDepthUnit = "ft"

// DefaultMooringInspectionIntervalMonths is the fallback inspection cadence (months) when
// a tenant has no harbor_settings row yet.
const DefaultMooringInspectionIntervalMonths = 12

// DefaultOffPositionToleranceM is the fallback distance tolerance (meters, ~33 ft) beyond
// which an observed mooring position is marked off position.
const DefaultOffPositionToleranceM = 10.0

// depthUnitOr coerces a stored depth_unit to a valid value, defaulting to feet.
func depthUnitOr(u string) string {
	if u == "m" {
		return "m"
	}
	return DefaultDepthUnit
}

// SwingRadiusM computes a vessel's mooring swing-circle radius in meters:
// R = LOA(m) + swing_allowance(m). The block is the circle center, the boat's far
// end the edge. allowanceM is the per-harbor rode/chain horizontal reach (a
// harbor_settings knob). This is the server source of truth for the radius; the
// client only previews. (Depth-aware swing — sqrt(rode^2 - depth^2) + LOA — is a
// future Slice-2 extension once depth data exists.)
func SwingRadiusM(loaFt, allowanceM float64) float64 {
	return loaFt*feetToMeters + allowanceM
}
