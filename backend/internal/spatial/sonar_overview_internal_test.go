package spatial

import "testing"

// TestChooseSonarOverview checks the zoom→overview selection: coarser levels at low zoom (fewer
// tiles to union), full res when zoomed in, robust fallbacks, and clamping to available levels.
func TestChooseSonarOverview(t *testing.T) {
	all := []int32{1, 4, 16, 64}
	const basePixel = 0.05 // 5 cm/px high-res sonar
	// (z,y) pairs near Provincetown (~42°N).
	cases := []struct {
		name  string
		z, y  int
		base  float64
		avail []int32
		want  int32
	}{
		{"very low zoom → coarsest", 14, 6079, basePixel, all, 64},
		{"mid zoom", 16, 24318, basePixel, all, 16},
		{"higher zoom → finer", 18, 97273, basePixel, all, 4},
		{"very high zoom → full res", 21, 778184, basePixel, all, 1},
		{"no base pixel → full res", 16, 24318, 0, all, 1},
		{"no overviews recorded → 1", 16, 24318, basePixel, nil, 1},
		{"clamp to available (no 64/4)", 14, 6079, basePixel, []int32{1, 16}, 16},
	}
	for _, c := range cases {
		if got := chooseSonarOverview(c.z, c.y, c.base, c.avail); got != c.want {
			t.Errorf("%s: chooseSonarOverview(z%d) = %d, want %d", c.name, c.z, got, c.want)
		}
	}
}
