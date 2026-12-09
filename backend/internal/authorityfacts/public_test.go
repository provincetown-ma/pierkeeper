package authorityfacts

import (
	"encoding/json"
	"testing"
)

func TestFormatPublicRateSummary(t *testing.T) {
	min200 := int64(20000)
	overage := int64(500)
	overage10 := int64(1000)
	base20 := 20.0

	cases := []struct {
		name     string
		fieldKey string
		label    string
		rate     RateValue
		want     string
	}{
		{
			name:     "seasonal mooring flat",
			fieldKey: "moorings.seasonal_fee",
			label:    "Seasonal mooring fee",
			rate:     RateValue{AmountCents: 10000, Period: PeriodSeason, Basis: BasisPerVessel},
			want:     "Seasonal mooring from $100",
		},
		{
			name:     "seasonal mooring per foot",
			fieldKey: "moorings.seasonal_fee",
			label:    "Seasonal mooring fee",
			rate:     RateValue{AmountCents: 800, Period: PeriodSeason, Basis: BasisPerFoot},
			want:     "Seasonal mooring from $8/ft",
		},
		{
			name:     "seasonal slip per foot with minimum",
			fieldKey: "slips.seasonal_fee",
			label:    "Seasonal slip fee",
			rate:     RateValue{AmountCents: 12500, Period: PeriodSeason, Basis: BasisPerFoot, MinimumCents: &min200},
			want:     "Seasonal slip from $125/ft (min $200)",
		},
		{
			name:     "transient night rate",
			fieldKey: "transient.night_rate",
			label:    "Transient night rate",
			rate:     RateValue{AmountCents: 5550, Period: PeriodNight, Basis: BasisPerVessel},
			want:     "Transient berth from $55.50/night",
		},
		{
			name:     "launch ramp free",
			fieldKey: "launch_ramp.fee",
			label:    "Launch ramp fee",
			rate:     RateValue{AmountCents: 0, Period: PeriodOnce, Basis: BasisPerVessel},
			want:     "Launch ramp: Free",
		},
		{
			name:     "custom field with commas and overage",
			fieldKey: "slips.dinghy_fee",
			label:    "Dinghy slip fee",
			rate:     RateValue{AmountCents: 120000, Period: PeriodYear, Basis: BasisPerVessel, OverageCentsPerFt: &overage},
			want:     "Dinghy slip fee from $1,200",
		},
		{
			name:     "monthly per vessel",
			fieldKey: "moorings.waitlist_fee",
			label:    "Mooring waitlist fee",
			rate:     RateValue{AmountCents: 2500, Period: PeriodMonth, Basis: BasisPerVessel},
			want:     "Mooring waitlist fee from $25/mo",
		},
		{
			name:     "zero base per vessel with minimum",
			fieldKey: "moorings.seasonal_fee",
			label:    "Seasonal mooring fee",
			rate:     RateValue{AmountCents: 0, Period: PeriodSeason, Basis: BasisPerVessel, MinimumCents: &min200},
			want:     "Seasonal mooring from $200",
		},
		{
			name:     "non-zero base per vessel with minimum",
			fieldKey: "moorings.seasonal_fee",
			label:    "Seasonal mooring fee",
			rate:     RateValue{AmountCents: 5000, Period: PeriodSeason, Basis: BasisPerVessel, MinimumCents: &min200},
			want:     "Seasonal mooring from $50 (min $200)",
		},
		{
			name:     "zero base with overage",
			fieldKey: "moorings.seasonal_fee",
			label:    "Seasonal mooring fee",
			rate:     RateValue{AmountCents: 0, Period: PeriodSeason, Basis: BasisPerVessel, BaseLengthFt: &base20, OverageCentsPerFt: &overage10},
			want:     "Seasonal mooring from $10/ft over 20 ft",
		},
		{
			name:     "zero base with overage and minimum",
			fieldKey: "moorings.seasonal_fee",
			label:    "Seasonal mooring fee",
			rate:     RateValue{AmountCents: 0, Period: PeriodSeason, Basis: BasisPerVessel, BaseLengthFt: &base20, OverageCentsPerFt: &overage10, MinimumCents: &min200},
			want:     "Seasonal mooring from $10/ft over 20 ft (min $200)",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := FormatPublicRateSummary(tc.fieldKey, tc.label, tc.rate)
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestPublicRateSummaryFromJSON(t *testing.T) {
	for _, raw := range []string{`{}`, `null`, `"bad"`} {
		if got := publicRateSummaryFromJSON("moorings.seasonal_fee", "Seasonal mooring fee", json.RawMessage(raw)); got != nil {
			t.Fatalf("publicRateSummaryFromJSON(%s) = %q, want nil", raw, *got)
		}
	}
	got := publicRateSummaryFromJSON(
		"moorings.seasonal_fee",
		"Seasonal mooring fee",
		json.RawMessage(`{"amount_cents":10000,"period":"season","basis":"per_vessel"}`),
	)
	if got == nil || *got != "Seasonal mooring from $100" {
		t.Fatalf("publicRateSummaryFromJSON valid = %v, want %q", got, "Seasonal mooring from $100")
	}
}

func TestPublicFactLabelAndSanitizeURL(t *testing.T) {
	if got := PublicFactLabel("moorings.application_link", "Mooring application link", TypeLink); got != "Mooring application" {
		t.Fatalf("moorings.application_link label = %q", got)
	}
	if got := PublicFactLabel("slips.waitlist_standings_link", "Slip waitlist standings link", TypeLink); got != "Slip waitlist standings" {
		t.Fatalf("slips.waitlist_standings_link label = %q", got)
	}
	if got := PublicFactLabel("transient.booking_link", "Transient booking link", TypeLink); got != "Reserve a transient berth" {
		t.Fatalf("transient.booking_link label = %q", got)
	}
	if got := PublicFactLabel("links.custom_map", "Harbor map link", TypeLink); got != "Harbor map" {
		t.Fatalf("custom link label = %q", got)
	}

	for _, bad := range []string{
		"",
		"javascript:alert(1)",
		"data:text/html,hi",
		"ftp://example.com/file",
		"https://user:pass@example.com/",
		"http://127.0.0.1/test",
		"http://localhost/test",
		"https://example.com/bad url",
	} {
		if _, ok := sanitizePublicHTTPURL(bad); ok {
			t.Fatalf("sanitizePublicHTTPURL(%q) = true, want false", bad)
		}
	}
	if got, ok := sanitizePublicHTTPURL(" https://www.truro-ma.gov/harbor "); !ok || got != "https://www.truro-ma.gov/harbor" {
		t.Fatalf("sanitizePublicHTTPURL valid = %q, %v", got, ok)
	}
}
