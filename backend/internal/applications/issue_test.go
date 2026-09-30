package applications

import "testing"

func TestNextPermitNumber(t *testing.T) {
	cases := map[string]string{
		"K-009":   "K-010",
		"K-9":     "K-10",
		"2026-41": "2026-42",
		"M99":     "M100",
		"101":     "102",
		"ABC":     "",
		"":        "",
	}
	for in, want := range cases {
		if got := NextPermitNumber(in); got != want {
			t.Errorf("NextPermitNumber(%q) = %q, want %q", in, got, want)
		}
	}
}
