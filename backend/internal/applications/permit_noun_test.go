package applications

import "testing"

// A municipality names its permit types however it likes. Appending " permit" blindly put
// "Mooring permit permit" on a real invoice and in the email sent to the boater.
func TestPermitNoun(t *testing.T) {
	cases := map[string]string{
		"Dock Box":        "Dock Box permit",
		"Kayak Rack":      "Kayak Rack permit",
		"Mooring permit":  "Mooring permit",
		"Mooring Permit":  "Mooring Permit", // matching ignores case
		"  Dock Box  ":    "Dock Box permit",
		"Seasonal permit": "Seasonal permit",
		"":                "Permit",
	}
	for in, want := range cases {
		if got := permitNoun(in); got != want {
			t.Errorf("permitNoun(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestPermitChargeDescription(t *testing.T) {
	loa := 90.0
	cases := []struct {
		name, typeName, mode string
		rate                 int
		loaFt                *float64
		want                 string
	}{
		{"flat type", "Dock Box", "flat", 5000, nil, "Dock Box permit"},
		{"per foot spells out the arithmetic", "Mooring permit", "per_foot", 800, &loa,
			"Mooring permit (90 ft @ $8.00/ft)"},
		{"per foot without a length falls back to the plain noun", "Mooring permit", "per_foot", 800, nil,
			"Mooring permit"},
	}
	for _, c := range cases {
		if got := permitChargeDescription(c.typeName, c.mode, c.rate, c.loaFt); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}
