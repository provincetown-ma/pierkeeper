package applications

import "testing"

// setEstimatedFee is what stops the permit page showing a per-foot RATE as the cost. A 90 ft
// boat on an $8/ft mooring owes $720; the page showed "$8.00" until this existed.
func TestSetEstimatedFee(t *testing.T) {
	loa := func(f float64) *float64 { return &f }

	cases := []struct {
		name string
		rec  PermitRecord
		want *int
	}{
		{
			name: "flat type: the price is the fee",
			rec:  PermitRecord{PricingMode: "flat", PriceCents: 5000, BillingPeriod: "seasonal"},
			want: new(5000),
		},
		{
			name: "per foot: rate times length",
			rec:  PermitRecord{PricingMode: "per_foot", PriceCents: 800, BillingPeriod: "seasonal", VesselLoaFt: loa(90)},
			want: new(72000),
		},
		{
			name: "per foot: the municipal minimum floors a small boat",
			rec: PermitRecord{PricingMode: "per_foot", PriceCents: 800, BillingPeriod: "seasonal",
				VesselLoaFt: loa(10), MinimumChargeCents: 20000},
			want: new(20000),
		},
		{
			name: "per foot: a minimum never lowers a bigger boat's fee",
			rec: PermitRecord{PricingMode: "per_foot", PriceCents: 800, BillingPeriod: "seasonal",
				VesselLoaFt: loa(90), MinimumChargeCents: 20000},
			want: new(72000),
		},
		{
			name: "per foot with no vessel yields the minimum, never a guessed length",
			rec: PermitRecord{PricingMode: "per_foot", PriceCents: 800, BillingPeriod: "seasonal",
				MinimumChargeCents: 20000},
			want: new(20000),
		},
		{
			name: "no permit type resolved: assert nothing rather than a false cost",
			rec:  PermitRecord{},
			want: nil,
		},
	}
	for _, c := range cases {
		rec := c.rec
		setEstimatedFee(&rec)
		switch {
		case c.want == nil && rec.EstimatedFeeCents != nil:
			t.Errorf("%s: want nil, got %d", c.name, *rec.EstimatedFeeCents)
		case c.want != nil && rec.EstimatedFeeCents == nil:
			t.Errorf("%s: want %d, got nil", c.name, *c.want)
		case c.want != nil && *rec.EstimatedFeeCents != *c.want:
			t.Errorf("%s: want %d, got %d", c.name, *c.want, *rec.EstimatedFeeCents)
		}
	}
}

//go:fix inline
func intp(v int) *int { return new(v) }
