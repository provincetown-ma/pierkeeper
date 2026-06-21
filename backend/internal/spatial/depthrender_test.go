package spatial

import (
	"math"
	"testing"
)

// TestSpectrumFraction asserts the non-linear 10/85/5 depth→spectrum allocation: the band
// breakpoints land at 0.0 / 0.10 / 0.95, the mooring band (5–25 ft) spans the bulk of the
// spectrum, and the >25 ft tail occupies the final 5%.
func TestSpectrumFraction(t *testing.T) {
	const maxDepth = 12.0 // ~40 ft survey, so the deep band has extent
	approx := func(got, want float64) bool { return math.Abs(got-want) < 1e-9 }

	cases := []struct {
		name  string
		depth float64
		want  float64
	}{
		{"at/above 1ft floor", depthD1, 0.0},
		{"below 1ft clamps", 0.1, 0.0},
		{"5ft = 10%", depthD5, 0.10},
		{"25ft = 95%", depthD25, 0.95},
	}
	for _, c := range cases {
		if got := spectrumFraction(c.depth, maxDepth); !approx(got, c.want) {
			t.Errorf("%s: spectrumFraction(%v)=%v, want %v", c.name, c.depth, got, c.want)
		}
	}

	// Mid mooring band stays inside (0.10, 0.95) and is monotonic increasing.
	mid := spectrumFraction((depthD5+depthD25)/2, maxDepth)
	if !(mid > 0.10 && mid < 0.95) {
		t.Errorf("mid-band fraction %v not in (0.10, 0.95)", mid)
	}
	// Deep tail: between 0.95 and 1.0, clamped at maxDepth.
	if f := spectrumFraction(maxDepth, maxDepth); !approx(f, 1.0) {
		t.Errorf("maxDepth fraction = %v, want 1.0", f)
	}
	if f := spectrumFraction(maxDepth+50, maxDepth); !approx(f, 1.0) {
		t.Errorf("beyond-max fraction = %v, want clamp 1.0", f)
	}
	// A shallow survey (max ≤ 25 ft) collapses the deep band to 0.95.
	if f := spectrumFraction(100, 3.0); !approx(f, 0.95) {
		t.Errorf("range-less deep fraction = %v, want 0.95", f)
	}
}

// TestDepthColor: shallow is warm (r>b), deep is cool (b>r), monotone fraction → palette walk.
func TestDepthColor(t *testing.T) {
	const maxDepth = 12.0
	rS, _, bS := depthColor(depthD1, maxDepth) // shallowest
	if !(rS > bS) {
		t.Errorf("shallow color (%d,_,%d) not warm (want r>b)", rS, bS)
	}
	rD, _, bD := depthColor(maxDepth, maxDepth) // deepest
	if !(bD > rD) {
		t.Errorf("deep color (%d,_,%d) not cool (want b>r)", rD, bD)
	}
}

// TestHillshadeGrid: a flat seabed shades uniformly to ~cos(zenith); a tilted plane varies but
// stays in [0,1].
func TestHillshadeGrid(t *testing.T) {
	const n = 5
	flat := make([][]float64, n)
	valid := make([][]bool, n)
	for r := 0; r < n; r++ {
		flat[r] = make([]float64, n)
		valid[r] = make([]bool, n)
		for c := 0; c < n; c++ {
			valid[r][c] = true // constant elevation 0
		}
	}
	sh := hillshadeGrid(flat, valid, 1.0)
	wantFlat := math.Cos((90 - hillshadeAltitudeDeg) * math.Pi / 180) // ≈0.707 at alt 45
	if math.Abs(sh[2][2]-wantFlat) > 1e-9 {
		t.Errorf("flat shade = %v, want ≈%v", sh[2][2], wantFlat)
	}

	// A plane sloping up toward +x: interior cells should differ from flat and stay in range.
	slope := make([][]float64, n)
	for r := 0; r < n; r++ {
		slope[r] = make([]float64, n)
		for c := 0; c < n; c++ {
			slope[r][c] = float64(c) // rises eastward
		}
	}
	ss := hillshadeGrid(slope, valid, 1.0)
	if ss[2][2] < 0 || ss[2][2] > 1 {
		t.Errorf("slope shade %v out of [0,1]", ss[2][2])
	}
	if math.Abs(ss[2][2]-wantFlat) < 1e-6 {
		t.Errorf("slope shade %v should differ from flat %v", ss[2][2], wantFlat)
	}
}

// TestCompositeDepthTile: drying cells render warm (intertidal tan / brown hatch), deep cells
// render cool, nodata is transparent, and the output is a 256×256 image.
func TestCompositeDepthTile(t *testing.T) {
	const offset = -1.45
	const maxDepth = 12.0

	vals := make([][]float64, depthGrid)
	for r := 0; r < depthGrid; r++ {
		vals[r] = make([]float64, depthGrid)
		for c := 0; c < depthGrid; c++ {
			vals[r][c] = depthNoData // start all nodata
		}
	}
	// Drying block (elev 0 → depth = offset < 0) around image pixel (10,10) → grid (14,14).
	for r := 8; r < 28; r++ {
		for c := 8; c < 28; c++ {
			vals[r][c] = 0.0
		}
	}
	// Deep block (elev -8 → depth 6.55 m) around image pixel (50,50) → grid (54,54).
	for r := 48; r < 68; r++ {
		for c := 48; c < 68; c++ {
			vals[r][c] = -8.0
		}
	}

	img, ok := compositeDepthTile(vals, offset, maxDepth, 0.73 /*~42°N*/, 2.0)
	if !ok {
		t.Fatal("compositeDepthTile hasContent=false, want true")
	}
	if b := img.Bounds(); b.Dx() != depthTileSize || b.Dy() != depthTileSize {
		t.Fatalf("image bounds %v, want %dx%d", b, depthTileSize, depthTileSize)
	}

	// Drying pixel: opaque + warm (tan or brown hatch, both r>b).
	dr, dg, db, da := img.At(10, 10).RGBA()
	if da>>8 != 255 {
		t.Errorf("drying pixel alpha = %d, want 255", da>>8)
	}
	if !(dr>>8 > db>>8) {
		t.Errorf("drying pixel (%d,%d,%d) not warm (want r>b)", dr>>8, dg>>8, db>>8)
	}

	// Deep pixel: opaque + cool (b>r).
	pr, pg, pb, pa := img.At(50, 50).RGBA()
	if pa>>8 != 255 {
		t.Errorf("deep pixel alpha = %d, want 255", pa>>8)
	}
	if !(pb>>8 > pr>>8) {
		t.Errorf("deep pixel (%d,%d,%d) not cool (want b>r)", pr>>8, pg>>8, pb>>8)
	}

	// Nodata pixel (far corner): fully transparent.
	if _, _, _, na := img.At(200, 200).RGBA(); na != 0 {
		t.Errorf("nodata pixel alpha = %d, want 0", na>>8)
	}
}

// TestCompositeDepthTileEmpty: an all-nodata grid has no content.
func TestCompositeDepthTileEmpty(t *testing.T) {
	vals := make([][]float64, depthGrid)
	for r := 0; r < depthGrid; r++ {
		vals[r] = make([]float64, depthGrid)
		for c := 0; c < depthGrid; c++ {
			vals[r][c] = depthNoData
		}
	}
	if _, ok := compositeDepthTile(vals, -1.45, 12.0, 0.73, 2.0); ok {
		t.Error("all-nodata grid hasContent=true, want false")
	}
}
