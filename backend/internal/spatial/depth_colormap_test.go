package spatial

import (
	"strconv"
	"strings"
	"testing"
)

// cmStop is a parsed ST_ColorMap line: an elevation stop (or the "nv" nodata line) + RGBA.
type cmStop struct {
	elev       float64
	r, g, b, a int
	isNoData   bool
}

func parseColorMap(t *testing.T, s string) []cmStop {
	t.Helper()
	var out []cmStop
	for _, raw := range strings.Split(s, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		f := strings.Fields(line)
		if len(f) < 5 {
			t.Fatalf("colormap line %q has %d fields, want 5", line, len(f))
		}
		st := cmStop{}
		if f[0] == "nv" {
			st.isNoData = true
		} else {
			v, err := strconv.ParseFloat(f[0], 64)
			if err != nil {
				t.Fatalf("colormap line %q: bad elevation: %v", line, err)
			}
			st.elev = v
		}
		st.r, _ = strconv.Atoi(f[1])
		st.g, _ = strconv.Atoi(f[2])
		st.b, _ = strconv.Atoi(f[3])
		st.a, _ = strconv.Atoi(f[4])
		out = append(out, st)
	}
	return out
}

// TestDepthColorMap asserts the elevation-space ramp depthColorMap feeds ST_ColorMap: stops are
// in strictly DESCENDING elevation (shallow→deep, as ST_ColorMap requires), the shallow end is
// warm (red-dominant), the deep end is cool (blue-dominant), the data span matches the survey's
// elevation extremes, all data stops are opaque, and a transparent "nv 0 0 0 0" terminates it.
func TestDepthColorMap(t *testing.T) {
	const offset = -1.45
	const minDepth = 0.55 // shallowest
	const maxDepth = 4.55 // deepest

	stops := parseColorMap(t, depthColorMap(offset, minDepth, maxDepth))
	if len(stops) < 3 {
		t.Fatalf("colormap has %d stops, want several data stops + nodata", len(stops))
	}

	last := stops[len(stops)-1]
	if !last.isNoData || last.r != 0 || last.g != 0 || last.b != 0 || last.a != 0 {
		t.Fatalf("last stop = %+v, want nodata 'nv 0 0 0 0'", last)
	}
	data := stops[:len(stops)-1]

	for i := 1; i < len(data); i++ {
		if !(data[i].elev < data[i-1].elev) {
			t.Fatalf("stop %d elev %v not < previous %v (want strictly descending)", i, data[i].elev, data[i-1].elev)
		}
	}

	eShallow := offset - minDepth // -2.0 (highest elevation)
	eDeep := offset - maxDepth    // -6.0 (lowest)
	if d := data[0].elev - eShallow; d > 1e-9 || d < -1e-9 {
		t.Fatalf("first (shallow) stop elev = %v, want %v", data[0].elev, eShallow)
	}
	if d := data[len(data)-1].elev - eDeep; d > 1e-9 || d < -1e-9 {
		t.Fatalf("last (deep) stop elev = %v, want %v", data[len(data)-1].elev, eDeep)
	}

	shallow := data[0]
	if !(shallow.r > shallow.b) {
		t.Fatalf("shallow stop %+v not warm (want r > b)", shallow)
	}
	deep := data[len(data)-1]
	if !(deep.b > deep.r) {
		t.Fatalf("deep stop %+v not cool (want b > r)", deep)
	}

	for i, st := range data {
		if st.a != 255 {
			t.Fatalf("data stop %d alpha = %d, want 255 (opaque)", i, st.a)
		}
	}
}

// TestDepthColorMapDegenerate: a flat survey (min==max) still yields a valid ramp (>=1 data
// stop + the nodata line) without dividing by zero.
func TestDepthColorMapDegenerate(t *testing.T) {
	stops := parseColorMap(t, depthColorMap(-1.0, 2.0, 2.0))
	if len(stops) < 2 {
		t.Fatalf("degenerate colormap has %d stops, want >=2", len(stops))
	}
	if !stops[len(stops)-1].isNoData {
		t.Fatalf("degenerate colormap last stop = %+v, want nodata", stops[len(stops)-1])
	}
}
