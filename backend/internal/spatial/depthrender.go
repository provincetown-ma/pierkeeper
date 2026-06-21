package spatial

import (
	"image"
	"image/color"
	"math"
)

// Depth-tile styling lives entirely in Go (the DB only clips/reprojects/resamples and dumps
// the elevation grid). compositeDepthTile turns a resampled NAVD88 elevation grid into a
// color-by-depth + hillshaded + intertidal-crosshatch RGBA tile.
//
// Conventions matched: depth = lowWaterOffset − elevation (the same conservative low-water
// convention as ValidateMooringPoint). Shallow = warm, deep = cool. The spectrum is allocated
// NON-linearly across depth so most of the color resolution lands in the 5–25 ft mooring band.

const (
	// Buffer (px each side) added around the 256-tile when resampling, so the hillshade 3×3
	// kernel has neighbours at tile edges. Cropped back to tileSize after compositing.
	depthTileSize = 256
	depthTileBuf  = 4
	depthGrid     = depthTileSize + 2*depthTileBuf // 264

	// Sentinel written for nodata/uncovered cells by the SQL dump (no real NAVD88 elevation is
	// anywhere near this). Anything ≤ depthNoDataThresh is treated as nodata → transparent.
	depthNoData       = -1000000.0
	depthNoDataThresh = -100000.0

	// Fixed physical depth band breakpoints (metres). These are absolute (mooring-relevant
	// depths), NOT survey-relative — the whole point is to focus color on 5–25 ft.
	depthD1  = 0.3048 // 1 ft — ramp floor (0–1 ft clamps to the shallowest color)
	depthD5  = 1.524  // 5 ft
	depthD25 = 7.62   // 25 ft

	// Spectrum allocation: 1–5 ft → 10%, 5–25 ft → 85%, 25 ft+ → remaining 5%.
	depthAllocShallow = 0.10
	depthAllocMid     = 0.85

	// Hillshade (GDAL/Horn). Vertical exaggeration makes the gentle seafloor relief visible.
	hillshadeAzimuthDeg  = 315.0
	hillshadeAltitudeDeg = 45.0
	hillshadeZFactor     = 3.0
	hillshadeStrength    = 0.5 // multiply blend: rgb *= (1−s) + s·shade

	// Intertidal crosshatch (drying areas, depth ≤ 0).
	hatchSpacingPx = 6
	hatchWidthPx   = 2
)

// depthPalette is palette B (spectral warm→cool), shallow → deep.
var depthPalette = [...][3]float64{
	{0xd7, 0x30, 0x27}, // shallow red
	{0xfc, 0x8d, 0x59}, // orange
	{0xfe, 0xe0, 0x90}, // pale yellow
	{0x91, 0xbf, 0xdb}, // light blue
	{0x45, 0x75, 0xb4}, // blue
	{0x31, 0x36, 0x95}, // deep dark blue
}

var (
	intertidalFill = [3]float64{0xcb, 0xb9, 0x94} // tan base
	hatchLine      = [3]float64{0x4a, 0x34, 0x18} // dark brown lines
)

// spectrumFraction maps a low-tide depth (m) to a [0,1] position in the palette, with the
// non-linear 10/85/5 allocation. maxDepthM is the survey's deepest charted depth, defining the
// extent of the deep (>25 ft) band; it is clamped so a shallow survey never divides by zero.
func spectrumFraction(depthM, maxDepthM float64) float64 {
	switch {
	case depthM <= depthD1:
		return 0
	case depthM <= depthD5:
		return depthAllocShallow * (depthM - depthD1) / (depthD5 - depthD1)
	case depthM <= depthD25:
		return depthAllocShallow + depthAllocMid*(depthM-depthD5)/(depthD25-depthD5)
	default:
		const midEnd = depthAllocShallow + depthAllocMid // 0.95
		if maxDepthM <= depthD25 {
			return midEnd
		}
		f := (depthM - depthD25) / (maxDepthM - depthD25)
		if f > 1 {
			f = 1
		}
		return midEnd + (1-midEnd)*f
	}
}

// depthColor interpolates palette B at the (non-linear) spectrum fraction for a depth.
func depthColor(depthM, maxDepthM float64) (r, g, b uint8) {
	s := spectrumFraction(depthM, maxDepthM)
	if s < 0 {
		s = 0
	} else if s > 1 {
		s = 1
	}
	n := len(depthPalette)
	pos := s * float64(n-1)
	i := int(math.Floor(pos))
	if i >= n-1 {
		i = n - 2
	}
	if i < 0 {
		i = 0
	}
	t := pos - float64(i)
	c0, c1 := depthPalette[i], depthPalette[i+1]
	lerp := func(a, b float64) uint8 { return uint8(math.Round(a + (b-a)*t)) }
	return lerp(c0[0], c1[0]), lerp(c0[1], c1[1]), lerp(c0[2], c1[2])
}

// hillshadeGrid computes a GDAL/Horn hillshade (shade in [0,1]) for every cell of the elevation
// grid. cellM is the ground cell size in metres. Invalid (nodata) neighbours fall back to the
// centre value so the kernel degrades to flat (no crash, no edge artefacts within the buffer).
func hillshadeGrid(elev [][]float64, valid [][]bool, cellM float64) [][]float64 {
	h := len(elev)
	if h == 0 {
		return nil
	}
	w := len(elev[0])
	out := make([][]float64, h)

	zenith := (90 - hillshadeAltitudeDeg) * math.Pi / 180
	azimuth := (360 - hillshadeAzimuthDeg + 90) * math.Pi / 180
	cosZen, sinZen := math.Cos(zenith), math.Sin(zenith)

	at := func(r, c, dr, dc int) float64 {
		nr, nc := r+dr, c+dc
		if nr >= 0 && nr < h && nc >= 0 && nc < w && valid[nr][nc] {
			return elev[nr][nc]
		}
		return elev[r][c] // replicate centre for missing/edge/nodata neighbours
	}

	for r := 0; r < h; r++ {
		out[r] = make([]float64, w)
		for c := 0; c < w; c++ {
			if !valid[r][c] {
				continue
			}
			a := at(r, c, -1, -1)
			b := at(r, c, -1, 0)
			cc := at(r, c, -1, 1)
			d := at(r, c, 0, -1)
			f := at(r, c, 0, 1)
			g := at(r, c, 1, -1)
			hh := at(r, c, 1, 0)
			ii := at(r, c, 1, 1)

			dzdx := ((cc + 2*f + ii) - (a + 2*d + g)) / (8 * cellM)
			dzdy := ((g + 2*hh + ii) - (a + 2*b + cc)) / (8 * cellM)

			slope := math.Atan(hillshadeZFactor * math.Hypot(dzdx, dzdy))
			aspect := math.Atan2(dzdy, -dzdx)
			shade := cosZen*math.Cos(slope) + sinZen*math.Sin(slope)*math.Cos(azimuth-aspect)
			if shade < 0 {
				shade = 0
			} else if shade > 1 {
				shade = 1
			}
			out[r][c] = shade
		}
	}
	return out
}

// isHatch reports whether cropped tile pixel (ix,iy) falls on a crosshatch line (both diagonals).
func isHatch(ix, iy int) bool {
	posMod := func(v, m int) int { return ((v % m) + m) % m }
	return posMod(ix+iy, hatchSpacingPx) < hatchWidthPx || posMod(ix-iy, hatchSpacingPx) < hatchWidthPx
}

// compositeDepthTile renders the final 256×256 RGBA tile from a buffered (depthGrid×depthGrid)
// elevation grid. Returns hasContent=false when no cell carries data. latRad is the tile-centre
// latitude (for the 3857→ground cell-size correction).
func compositeDepthTile(vals [][]float64, lowWaterOffsetM, maxDepthM, latRad float64, cell3857M float64) (image.Image, bool) {
	if len(vals) < depthGrid || len(vals[0]) < depthGrid {
		return nil, false
	}
	valid := make([][]bool, depthGrid)
	any := false
	for r := 0; r < depthGrid; r++ {
		valid[r] = make([]bool, depthGrid)
		for c := 0; c < depthGrid; c++ {
			if vals[r][c] > depthNoDataThresh {
				valid[r][c] = true
				any = true
			}
		}
	}
	if !any {
		return nil, false
	}

	cellM := cell3857M * math.Cos(latRad) // 3857 metres → ground metres
	if cellM <= 0 {
		cellM = cell3857M
	}
	shade := hillshadeGrid(vals, valid, cellM)

	img := image.NewRGBA(image.Rect(0, 0, depthTileSize, depthTileSize))
	for iy := 0; iy < depthTileSize; iy++ {
		for ix := 0; ix < depthTileSize; ix++ {
			r, c := iy+depthTileBuf, ix+depthTileBuf
			if !valid[r][c] {
				continue // transparent (zero RGBA)
			}
			depth := lowWaterOffsetM - vals[r][c]

			var base [3]float64
			if depth <= 0 {
				base = intertidalFill // drying → intertidal
			} else {
				cr, cg, cb := depthColor(depth, maxDepthM)
				base = [3]float64{float64(cr), float64(cg), float64(cb)}
			}

			s := shade[r][c]
			mul := (1 - hillshadeStrength) + hillshadeStrength*s
			out := [3]float64{base[0] * mul, base[1] * mul, base[2] * mul}

			// Crosshatch lines on drying cells, drawn crisp on top of the shaded fill.
			if depth <= 0 && isHatch(ix, iy) {
				out = hatchLine
			}

			img.Set(ix, iy, color.RGBA{clamp8(out[0]), clamp8(out[1]), clamp8(out[2]), 255})
		}
	}
	return img, true
}

// webMercatorWorldM is the full width/height of the EPSG:3857 world square in metres.
const webMercatorWorldM = 2 * 20037508.342789244

// tileCenterLatRad is the latitude (radians) of the centre of XYZ tile row y at zoom z — used to
// correct the 3857 pixel size to ground metres for the hillshade.
func tileCenterLatRad(z, y int) float64 {
	n := math.Exp2(float64(z))
	return math.Atan(math.Sinh(math.Pi * (1 - 2*(float64(y)+0.5)/n)))
}

// tileCellSize3857M is one tile pixel's size in 3857 metres at zoom z (before the cos-lat ground
// correction). The buffered grid keeps this pixel size, so it is the hillshade cell size too.
func tileCellSize3857M(z int) float64 {
	n := math.Exp2(float64(z))
	return webMercatorWorldM / n / float64(depthTileSize)
}

func clamp8(v float64) uint8 {
	if v <= 0 {
		return 0
	}
	if v >= 255 {
		return 255
	}
	return uint8(math.Round(v))
}
