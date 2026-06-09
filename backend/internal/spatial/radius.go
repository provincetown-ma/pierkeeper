package spatial

// feetToMeters is the international-foot conversion (exact).
const feetToMeters = 0.3048

// DefaultSwingAllowanceM is the fallback per-harbor rode/chain swing allowance (meters)
// used when a tenant has no harbor_settings row yet. R = LOA_m + allowance.
const DefaultSwingAllowanceM = 5.0

// SwingRadiusM computes a vessel's mooring swing-circle radius in meters:
// R = LOA(m) + swing_allowance(m). The block is the circle center, the boat's far
// end the edge. allowanceM is the per-harbor rode/chain horizontal reach (a
// harbor_settings knob). This is the server source of truth for the radius; the
// client only previews. (Depth-aware swing — sqrt(rode^2 - depth^2) + LOA — is a
// future Slice-2 extension once depth data exists.)
func SwingRadiusM(loaFt, allowanceM float64) float64 {
	return loaFt*feetToMeters + allowanceM
}
