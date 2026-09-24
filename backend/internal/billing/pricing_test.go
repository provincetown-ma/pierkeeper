package billing

import "testing"

func TestPermitFeeCents(t *testing.T) {
	cases := []struct {
		name    string
		mode    string
		price   int
		loaFt   float64
		minimum int
		want    int
	}{
		// Flat types are untouched by LOA or the minimum — the price IS the fee.
		{"flat ignores loa", PricingModeFlat, 5000, 32, 0, 5000},
		{"flat ignores minimum", PricingModeFlat, 5000, 32, 20000, 5000},
		{"flat with no vessel", PricingModeFlat, 5000, 0, 0, 5000},
		{"unknown mode treated as flat", "", 5000, 32, 0, 5000},

		// Per-foot: rate x LOA.
		{"per foot whole", PricingModePerFoot, 800, 32, 0, 25600},
		{"per foot fractional loa", PricingModePerFoot, 800, 32.5, 0, 26000},
		// 825 * 30.5 = 25162.5 -> half-up -> 25163
		{"per foot rounds half up", PricingModePerFoot, 825, 30.5, 0, 25163},
		// 833 * 21.1 = 17576.3 -> 17576
		{"per foot rounds down", PricingModePerFoot, 833, 21.1, 0, 17576},

		// The municipal floor.
		{"minimum applies when under", PricingModePerFoot, 800, 10, 20000, 20000},
		{"minimum ignored when over", PricingModePerFoot, 800, 40, 20000, 32000},
		{"minimum exactly met", PricingModePerFoot, 800, 25, 20000, 20000},

		// Unknown length must not invent a bill.
		{"per foot no loa falls to minimum", PricingModePerFoot, 800, 0, 20000, 20000},
		{"per foot no loa no minimum is free", PricingModePerFoot, 800, 0, 0, 0},
		{"per foot negative loa", PricingModePerFoot, 800, -5, 0, 0},
		{"per foot zero rate", PricingModePerFoot, 0, 32, 15000, 15000},
		{"negative minimum clamped", PricingModePerFoot, 800, 10, -100, 8000},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := PermitFeeCents(c.mode, c.price, c.loaFt, c.minimum); got != c.want {
				t.Errorf("PermitFeeCents(%q, %d, %v, %d) = %d, want %d",
					c.mode, c.price, c.loaFt, c.minimum, got, c.want)
			}
		})
	}
}

// A renewal must never price differently from the grant that preceded it: same inputs,
// same fee. This is the invariant that keeps a holder's bill stable across terms.
func TestPermitFeeCentsIsDeterministic(t *testing.T) {
	grant := PermitFeeCents(PricingModePerFoot, 825, 30.5, 20000)
	renewal := PermitFeeCents(PricingModePerFoot, 825, 30.5, 20000)
	if grant != renewal {
		t.Fatalf("grant %d != renewal %d", grant, renewal)
	}
}
