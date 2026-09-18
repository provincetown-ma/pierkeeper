package finance

// ConvenienceFeeCents computes the pass-through card-processing fee added at online
// checkout: percent (in basis points) of the subtotal, rounded half-up to the nearest
// cent, plus the fixed part. A zero/negative subtotal is never charged a fee (nothing is
// being paid). Absorb-mode tenants never call this.
func ConvenienceFeeCents(subtotalCents, percentBp, fixedCents int) int {
	if subtotalCents <= 0 {
		return 0
	}
	pct := (subtotalCents*percentBp + 5000) / 10000 // round half-up at the cent
	return pct + fixedCents
}
