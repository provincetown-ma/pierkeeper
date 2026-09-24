package billing

import "math"

// Pricing modes for a permit type. The mode reinterprets permit_types.price_cents.
const (
	// PricingModeFlat: price_cents is the whole fee.
	PricingModeFlat = "flat"
	// PricingModePerFoot: price_cents is the rate PER FOOT of the vessel's LOA.
	PricingModePerFoot = "per_foot"
)

// PermitFeeCents is the single source of truth for what a permit type charges, used by
// both the grant and renewal paths so a renewal can never price differently from a grant.
// It is pure: callers resolve the LOA (grant snapshots it; renewal re-reads the vessel).
//
// flat     -> priceCents, unchanged. minimumCents does not apply: a flat fee IS the price,
//
//	and quietly raising it to a "minimum" would misprice every existing type.
//
// per_foot -> round(priceCents * loaFt) at the cent, then floored at minimumCents.
//
// An unknown or non-positive LOA on a per-foot type yields minimumCents (0 unless the HM
// set a floor) rather than a guess: we would rather visibly under-charge and have the HM
// correct it than invent a length and bill a resident for it.
func PermitFeeCents(mode string, priceCents int, loaFt float64, minimumCents int) int {
	if mode != PricingModePerFoot {
		return priceCents
	}
	if minimumCents < 0 {
		minimumCents = 0
	}
	if priceCents <= 0 || loaFt <= 0 || math.IsNaN(loaFt) || math.IsInf(loaFt, 0) {
		return minimumCents
	}
	// Half-up at the cent. math.Round does half-away-from-zero; both operands are
	// positive here, so that is half-up.
	cents := int(math.Round(float64(priceCents) * loaFt))
	if cents < minimumCents {
		return minimumCents
	}
	return cents
}
