package finance

// ConvenienceFeeCents computes the pass-through card-processing fee added at online
// checkout, for a municipality that recovers the cost of taking a card.
//
// The fee must be GROSSED UP, not simply added. Stripe charges its percentage on the
// total the payer pays, and that total includes this fee line. Adding `percent × subtotal`
// therefore leaves the municipality short, because Stripe then takes its percentage of the
// fee as well. On a $170.00 invoice at 2.9% + $0.30 the shortfall was $0.15, and it grows
// with the amount.
//
// So we solve for the total T that nets the subtotal after Stripe's cut:
//
//	T − (T × percent + fixed) = subtotal
//	T = (subtotal + fixed) ÷ (1 − percent)
//
// and return T − subtotal. Rounding is UP at the cent, so a rounding difference can never
// leave the municipality short; at worst the payer pays one cent more than Stripe charges.
//
// A zero or negative subtotal is never charged a fee, because nothing is being paid.
// Absorb-mode municipalities never call this.
//
// percentBp of 10000 or more cannot be recovered at all: every cent added is taken again,
// so no finite total nets the subtotal. Settings validation rejects that, and this function
// falls back to the plain additive fee rather than dividing by zero.
func ConvenienceFeeCents(subtotalCents, percentBp, fixedCents int) int {
	if subtotalCents <= 0 {
		return 0
	}
	if percentBp < 0 {
		percentBp = 0
	}
	if fixedCents < 0 {
		fixedCents = 0
	}

	denominator := 10000 - percentBp
	if denominator <= 0 {
		// Unrecoverable rate. Never divide by zero; charge the nominal fee instead.
		return (subtotalCents*percentBp+5000)/10000 + fixedCents
	}

	numerator := (subtotalCents + fixedCents) * 10000
	total := (numerator + denominator - 1) / denominator // round up at the cent
	return total - subtotalCents
}
