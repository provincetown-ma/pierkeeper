package spatial

import (
	"math"
	"testing"
)

func TestSwingRadiusM(t *testing.T) {
	cases := []struct {
		name       string
		loaFt      float64
		allowanceM float64
		want       float64
	}{
		// 30 ft × 0.3048 = 9.144 m + 5 m allowance = 14.144 m (≈ today's flat 15 m)
		{"thirty foot default allowance", 30, 5, 9.144 + 5},
		{"zero loa", 0, 5, 5},
		{"zero allowance", 40, 0, 40 * 0.3048},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := SwingRadiusM(c.loaFt, c.allowanceM)
			if math.Abs(got-c.want) > 1e-9 {
				t.Fatalf("SwingRadiusM(%v,%v) = %v, want %v", c.loaFt, c.allowanceM, got, c.want)
			}
		})
	}
}
