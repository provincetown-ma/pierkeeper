package finance

import "testing"

func TestConvenienceFeeCents(t *testing.T) {
	cases := []struct {
		name                       string
		subtotal, percentBp, fixed int
		want                       int
	}{
		// Grossed up: Stripe takes its percentage of the fee-inclusive total, so the fee
		// is (subtotal + fixed) ÷ (1 − percent) − subtotal, not percent × subtotal.
		{"stripe default on $100", 10000, 290, 30, 330},
		{"stripe default on $170", 17000, 290, 30, 539},
		{"rounds up at the cent", 999, 290, 30, 61},
		{"zero subtotal is never charged a fee", 0, 290, 30, 0},
		{"percent only", 5000, 300, 0, 155},
		{"fixed only", 5000, 0, 50, 50},
		{"no fee configured", 5000, 0, 0, 0},

		// Unrecoverable rates cannot be grossed up. Fall back to the additive fee rather
		// than divide by zero or by a negative. Settings validation rejects these.
		{"100 percent falls back to additive", 10000, 10000, 30, 10030},
		{"over 100 percent falls back to additive", 10000, 12000, 0, 12000},

		// Defensive: the settings layer rejects negatives, but the function stays total.
		{"negative inputs are treated as zero", 5000, -1, -1, 0},
	}
	for _, c := range cases {
		if got := ConvenienceFeeCents(c.subtotal, c.percentBp, c.fixed); got != c.want {
			t.Errorf("%s: ConvenienceFeeCents(%d,%d,%d) = %d, want %d",
				c.name, c.subtotal, c.percentBp, c.fixed, got, c.want)
		}
	}
}

// TestConvenienceFeeCoversStripesCut is the invariant the gross-up exists for: after
// Stripe takes its cut of the fee-inclusive total, the municipality is left with at least
// the invoice subtotal. The old additive fee failed this at every amount.
func TestConvenienceFeeCoversStripesCut(t *testing.T) {
	// Stripe's own fee on what the payer actually pays, rounded to the nearest cent.
	stripeCut := func(total, percentBp, fixed int) int {
		return (total*percentBp+5000)/10000 + fixed
	}

	rates := []struct{ percentBp, fixed int }{
		{290, 30}, // US card, the default
		{350, 0},  // percentage only
		{0, 30},   // fixed only
		{440, 30}, // a higher card rate
		{80, 500}, // ACH-shaped: low percentage, high fixed
	}
	subtotals := []int{1, 99, 100, 999, 5000, 17000, 25000, 100000, 1000000, 9999999}

	for _, r := range rates {
		for _, sub := range subtotals {
			fee := ConvenienceFeeCents(sub, r.percentBp, r.fixed)
			total := sub + fee
			net := total - stripeCut(total, r.percentBp, r.fixed)
			if net < sub {
				t.Errorf("subtotal %d at %dbp+%d: fee %d leaves net %d, short by %d",
					sub, r.percentBp, r.fixed, fee, net, sub-net)
			}
			// Rounding may over-collect, but only ever by a single cent.
			if net > sub+1 {
				t.Errorf("subtotal %d at %dbp+%d: fee %d over-collects by %d cents",
					sub, r.percentBp, r.fixed, fee, net-sub)
			}
		}
	}
}

//go:fix inline
func capPtr(c int) *int { return new(c) }

// The spec's worked example: $720.00, card 2.9% + $0.30, bank 0.8% capped at $5.00.
var (
	exampleCard = MethodFee{PercentBp: 290, FixedCents: 30}
	exampleBank = MethodFee{PercentBp: 80, CapCents: 500}
)

func examplePolicy(mode string, capCents *int) FeePolicy {
	return FeePolicy{Mode: mode, ContributionCap: capCents, Card: exampleCard, Bank: exampleBank}
}

func TestPayerFeeCents(t *testing.T) {
	cases := []struct {
		name     string
		method   string
		subtotal int
		policy   FeePolicy
		want     int
	}{
		// Absorb with no cap: the town covers every fee, whatever the method.
		{"absorb no cap, card", MethodCard, 72000, examplePolicy(FeeModeAbsorb, nil), 0},
		{"absorb no cap, bank", MethodBank, 72000, examplePolicy(FeeModeAbsorb, nil), 0},

		// Absorb with a $10.00 cap. The bank fee is $5.00, under the cap, so the payer
		// pays nothing. The card fee is grossed up: the town must net $710.00, and a
		// total of $731.52 does that ($731.52 − $21.22 − $0.30 = $710.00). The spec's
		// table said $11.82, which is the $21.82 pass-through fee minus $10.00. That
		// fee is Stripe's cut on a $741.82 total, not on this smaller total, so it
		// overcharges the payer by $0.30.
		{"cap $10, bank", MethodBank, 72000, examplePolicy(FeeModeAbsorb, new(1000)), 0},
		{"cap $10, card", MethodCard, 72000, examplePolicy(FeeModeAbsorb, new(1000)), 1152},

		// Pass-through: the payer covers the whole fee. The bank fee is flat at the cap,
		// so it is exactly $5.00 and is NOT grossed up.
		{"pass-through, bank", MethodBank, 72000, examplePolicy(FeeModePassThrough, nil), 500},
		{"pass-through, card", MethodCard, 72000, examplePolicy(FeeModePassThrough, nil), 2182},
		{"pass-through ignores the cap", MethodCard, 72000, examplePolicy(FeeModePassThrough, new(1000)), 2182},

		// A cap of 0 means the town covers nothing: the same as pass-through.
		{"absorb cap 0, card", MethodCard, 72000, examplePolicy(FeeModeAbsorb, new(0)), 2182},
		{"absorb cap 0, bank", MethodBank, 72000, examplePolicy(FeeModeAbsorb, new(0)), 500},

		// Cap boundaries around the $5.00 bank fee.
		{"bank, cap one cent below the fee", MethodBank, 72000, examplePolicy(FeeModeAbsorb, new(499)), 1},
		{"bank, cap equal to the fee", MethodBank, 72000, examplePolicy(FeeModeAbsorb, new(500)), 0},
		{"bank, cap one cent above the fee", MethodBank, 72000, examplePolicy(FeeModeAbsorb, new(501)), 0},
		// Cap boundaries for card. When the payer adds nothing, Stripe's card fee on the
		// $720.00 total is $21.18 (2.9% = $20.88, plus $0.30). A cap of $21.18 or more
		// covers it all. One cent below costs the payer TWO cents: Stripe takes 2.9% of
		// the added cents too, and its percentage rounds up.
		{"card, cap one cent below the fee", MethodCard, 72000, examplePolicy(FeeModeAbsorb, new(2117)), 2},
		{"card, cap equal to the fee", MethodCard, 72000, examplePolicy(FeeModeAbsorb, new(2118)), 0},
		{"card, cap one cent above the fee", MethodCard, 72000, examplePolicy(FeeModeAbsorb, new(2119)), 0},

		// Far above $625 (where 0.8% reaches $5.00): the flat fee is exactly the cap.
		{"bank $5,000 pass-through", MethodBank, 500000, examplePolicy(FeeModePassThrough, nil), 500},
		// Below $625 the bank fee is a percentage and is grossed up: $100 → $0.81.
		{"bank $100 pass-through", MethodBank, 10000, examplePolicy(FeeModePassThrough, nil), 81},

		{"zero subtotal", MethodCard, 0, examplePolicy(FeeModePassThrough, nil), 0},
		{"cap above the subtotal", MethodCard, 500, examplePolicy(FeeModeAbsorb, new(1000)), 0},
		{"100 percent card falls back to additive", MethodCard, 10000,
			FeePolicy{Mode: FeeModePassThrough, Card: MethodFee{PercentBp: 10000, FixedCents: 30}}, 10030},
		{"100 percent bank with a cap is still the cap", MethodBank, 10000,
			FeePolicy{Mode: FeeModePassThrough, Bank: MethodFee{PercentBp: 10000, CapCents: 500}}, 500},
	}
	for _, c := range cases {
		if got := PayerFeeCents(c.method, c.subtotal, c.policy); got != c.want {
			t.Errorf("%s: PayerFeeCents = %d, want %d", c.name, got, c.want)
		}
	}
}

// PayerFeeCents must stay the same as ConvenienceFeeCents in the card, C = 0 case, so the
// existing checkout pricing does not change when checkout switches to the new rule.
func TestPayerFeeMatchesConvenienceFee(t *testing.T) {
	for _, r := range []struct{ bp, fixed int }{{290, 30}, {350, 0}, {0, 30}, {440, 30}, {80, 500}, {9999, 1}} {
		for s := 1; s <= 1000000; s = s*3 + 7 {
			p := FeePolicy{Mode: FeeModePassThrough, Card: MethodFee{PercentBp: r.bp, FixedCents: r.fixed}}
			if got, want := PayerFeeCents(MethodCard, s, p), ConvenienceFeeCents(s, r.bp, r.fixed); got != want {
				t.Errorf("S=%d %dbp+%d: PayerFeeCents %d != ConvenienceFeeCents %d", s, r.bp, r.fixed, got, want)
			}
		}
	}
}

// The invariant: with the payer's share P, the town nets at least S − C after Stripe's
// fee, and P is the smallest share that does so (one cent less would net less).
func TestPayerFeeInvariant(t *testing.T) {
	fees := []MethodFee{
		{PercentBp: 290, FixedCents: 30},
		{PercentBp: 350},
		{FixedCents: 30},
		{PercentBp: 80, CapCents: 500},
		{PercentBp: 80, FixedCents: 25, CapCents: 500},
		{PercentBp: 150, FixedCents: 10, CapCents: 1000},
	}
	caps := []*int{nil, new(0), new(1), new(250), new(500), new(1000), new(5000)}
	subtotals := []int{100, 101, 999, 5000, 17000, 62500, 72000, 100000, 500000, 1000000}
	for _, f := range fees {
		for _, mode := range []string{FeeModeAbsorb, FeeModePassThrough} {
			for _, cp := range caps {
				for _, s := range subtotals {
					for _, method := range []string{MethodCard, MethodBank} {
						p := FeePolicy{Mode: mode, ContributionCap: cp, Card: f, Bank: f}
						got := PayerFeeCents(method, s, p)
						if got < 0 {
							t.Fatalf("negative fee %d", got)
						}
						if mode == FeeModeAbsorb && cp == nil {
							if got != 0 {
								t.Errorf("absorb with no cap must be 0, got %d", got)
							}
							continue
						}
						c := 0
						if mode == FeeModeAbsorb {
							c = *cp
						}
						target := s - c
						net := func(pp int) int { return s + pp - stripeFeeCents(s+pp, f) }
						if net(got) < target {
							t.Errorf("%+v %s c=%d S=%d: P=%d nets %d < %d", f, method, c, s, got, net(got), target)
						}
						if got > 0 && net(got-1) >= target {
							t.Errorf("%+v %s c=%d S=%d: P=%d is not minimal", f, method, c, s, got)
						}
					}
				}
			}
		}
	}
}

func TestPlatformFeeCents(t *testing.T) {
	cases := []struct {
		name           string
		total, fee     int
		want           int
	}{
		{"default $1 on $100 charge", 10000, 100, 100},
		{"custom $2.50 on $50 charge", 5000, 250, 250},
		{"zero configured fee waives platform fee", 5000, 0, 0},
		{"negative configured fee is clamped to zero", 5000, -50, 0},
		{"zero total produces zero fee", 0, 100, 0},
		{"negative total produces zero fee", -500, 100, 0},
		{"configured fee exceeding total caps at total", 75, 100, 75},
	}
	for _, c := range cases {
		if got := PlatformFeeCents(c.total, c.fee); got != c.want {
			t.Errorf("%s: PlatformFeeCents(%d, %d) = %d, want %d", c.name, c.total, c.fee, got, c.want)
		}
	}
}
