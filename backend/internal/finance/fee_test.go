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
