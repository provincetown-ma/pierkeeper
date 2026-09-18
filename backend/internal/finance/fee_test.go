package finance

import "testing"

func TestConvenienceFeeCents(t *testing.T) {
	cases := []struct {
		name                       string
		subtotal, percentBp, fixed int
		want                       int
	}{
		{"stripe default on $100", 10000, 290, 30, 320},  // 290 + 30
		{"rounds to the nearest cent", 999, 290, 30, 59}, // 28.971 → 29, +30
		{"zero subtotal is never charged a fee", 0, 290, 30, 0},
		{"percent only", 5000, 300, 0, 150},
		{"fixed only", 5000, 0, 50, 50},
		{"no fee configured", 5000, 0, 0, 0},
	}
	for _, c := range cases {
		if got := ConvenienceFeeCents(c.subtotal, c.percentBp, c.fixed); got != c.want {
			t.Fatalf("%s: ConvenienceFeeCents(%d,%d,%d) = %d, want %d",
				c.name, c.subtotal, c.percentBp, c.fixed, got, c.want)
		}
	}
}
