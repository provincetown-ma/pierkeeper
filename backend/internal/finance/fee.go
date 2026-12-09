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
// This is the card, C = 0 case of PayerFeeCents: PayerFeeCents(MethodCard, S, a
// pass_through policy) gives the same value. Checkout prices every fee with PayerFeeCents;
// this function stays as the reference for that case.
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

// Payment methods a payer can choose at online checkout. The values are Stripe's payment
// method type names, and payments.method stores the same values.
const (
	MethodCard = "card"
	MethodBank = "us_bank_account"
)

// MethodFee is what Stripe charges for one payment method. CapCents is the most Stripe
// takes on one payment (0 = no cap). Card has no cap; US bank debit is capped at $5.00.
type MethodFee struct{ PercentBp, FixedCents, CapCents int }

// FeePolicy is the municipality's processing-fee rule, for both methods.
//
// Mode absorb: the municipality covers the fee. ContributionCap limits what it covers per
// payment. nil means it covers the whole fee. A value of 0 means it covers nothing. Do not
// treat nil and 0 as the same value.
//
// Mode pass_through: the payer covers the whole fee. ContributionCap is ignored.
type FeePolicy struct {
	Mode            string
	ContributionCap *int
	Card, Bank      MethodFee
}

// stripeFeeCents is Stripe's fee on a payment of totalCents with this method. The
// percentage part rounds UP, so the estimate is never below what Stripe takes.
func stripeFeeCents(totalCents int, f MethodFee) int {
	fee := (totalCents*f.PercentBp+9999)/10000 + f.FixedCents
	if f.CapCents > 0 && fee > f.CapCents {
		fee = f.CapCents
	}
	return fee
}

// PayerFeeCents is the ONE fee rule for card and bank payments. It returns the part of the
// processing fee that the payer covers, for a subtotal paid with the given method.
//
// The municipality contributes C: 0 in pass_through, the cap in absorb with a cap. In
// absorb with no cap the payer covers nothing, so the result is 0.
//
// The payer covers P = T − S, where T is the smallest total that leaves the municipality
// at least S − C after Stripe takes its fee from T. Stripe takes its percentage of the
// whole total, which includes P, so P is solved for, not added (see ConvenienceFeeCents).
//
// A capped bank fee is flat above the cap. A flat fee needs no gross-up, so a large bank
// payment carries exactly the cap. Grossing it up would overcharge every such payment.
//
// All arithmetic is in integer cents. The closed form gives a first estimate, and a short
// walk then finds the exact smallest T. The net amount T − fee(T) never decreases as T
// grows, because the fee grows by at most one cent per cent of T. So the walk is exact.
func PayerFeeCents(method string, subtotalCents int, p FeePolicy) int {
	if subtotalCents <= 0 {
		return 0
	}
	contribution := 0
	switch p.Mode {
	case FeeModePassThrough:
		contribution = 0
	default: // absorb
		if p.ContributionCap == nil {
			return 0
		}
		contribution = max(*p.ContributionCap, 0)
	}
	target := subtotalCents - contribution // what the municipality must net
	if target <= 0 {
		return 0
	}

	f := p.Card
	if method == MethodBank {
		f = p.Bank
	}
	f.PercentBp = max(f.PercentBp, 0)
	f.FixedCents = max(f.FixedCents, 0)
	f.CapCents = max(f.CapCents, 0)

	denominator := 10000 - f.PercentBp
	if denominator <= 0 && f.CapCents == 0 {
		// Unrecoverable rate with no cap: no finite total nets the target. Never divide
		// by zero; the payer covers the nominal fee less the contribution instead.
		nominal := (subtotalCents*f.PercentBp+9999)/10000 + f.FixedCents
		return max(nominal-contribution, 0)
	}

	// First estimate: the uncapped closed form, T = ceil((target + fixed) / (1 − r)).
	total := -1
	if denominator > 0 {
		total = ((target+f.FixedCents)*10000 + denominator - 1) / denominator
	}
	// A capped fee is flat: T = target + cap nets the target once the fee reaches the cap.
	if f.CapCents > 0 && (total < 0 || target+f.CapCents < total) {
		total = target + f.CapCents
	}

	nets := func(t int) bool { return t-stripeFeeCents(t, f) >= target }
	for !nets(total) {
		total++
	}
	for total-1 > 0 && nets(total-1) {
		total--
	}
	return max(total-subtotalCents, 0)
}

// PlatformFeeCents returns the platform per-transaction fee in cents for a direct charge
// of totalCents given the Authority's configured fee, capped at totalCents.
func PlatformFeeCents(totalCents, configuredFeeCents int) int {
	if totalCents <= 0 || configuredFeeCents <= 0 {
		return 0
	}
	if configuredFeeCents > totalCents {
		return totalCents
	}
	return configuredFeeCents
}
