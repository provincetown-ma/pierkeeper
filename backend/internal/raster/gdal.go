// Package raster wraps the GDAL CLI (gdalinfo / gdal_translate) so the server can read a large
// GeoTIFF in memory-flat spatial WINDOWS — the basis of the async, windowed sonar ingest. The
// app image ships the GDAL binaries (see backend/Dockerfile); the worker shells out per window.
package raster

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os/exec"
	"strconv"
)

// Info is the subset of `gdalinfo -json` the ingest needs.
type Info struct {
	Width, Height   int
	Bands           int
	EPSG            int     // source CRS authority code (stac.proj:epsg)
	Projected       bool    // a projected/metric CRS (vs geographic degrees)
	WGS84ExtentJSON string  // the 4326 extent as a GeoJSON polygon
	PixelSizeM      float64 // |geoTransform[1]| — source pixel width (CRS units; metres for a projected CRS)
}

// Available reports whether the GDAL CLI is on PATH (so callers can fail a job with a clear
// message rather than a cryptic exec error).
func Available() bool {
	_, infoErr := exec.LookPath("gdalinfo")
	_, transErr := exec.LookPath("gdal_translate")
	return infoErr == nil && transErr == nil
}

// GDALInfo reads metadata from a local GeoTIFF path via `gdalinfo -json`.
func GDALInfo(ctx context.Context, path string) (Info, error) {
	out, err := exec.CommandContext(ctx, "gdalinfo", "-json", path).Output() // #nosec G204 -- fixed program; the arguments are a server-side staging path and integers
	if err != nil {
		return Info{}, fmt.Errorf("gdalinfo: %w", err)
	}
	var raw struct {
		Size         []int             `json:"size"`
		Bands        []json.RawMessage `json:"bands"`
		WGS84Extent  json.RawMessage   `json:"wgs84Extent"`
		GeoTransform []float64         `json:"geoTransform"`
		STAC         struct {
			EPSG     int `json:"proj:epsg"`
			ProjJSON struct {
				Type string `json:"type"`
			} `json:"proj:projjson"`
		} `json:"stac"`
	}
	if err := json.Unmarshal(out, &raw); err != nil {
		return Info{}, fmt.Errorf("parse gdalinfo: %w", err)
	}
	if len(raw.Size) != 2 {
		return Info{}, fmt.Errorf("gdalinfo: unexpected size %v", raw.Size)
	}
	// geoTransform = [originX, pixelWidth, 0, originY, 0, -pixelHeight]; index 1 is the pixel width.
	pixelM := 0.0
	if len(raw.GeoTransform) >= 2 {
		pixelM = math.Abs(raw.GeoTransform[1])
	}
	return Info{
		Width:           raw.Size[0],
		Height:          raw.Size[1],
		Bands:           len(raw.Bands),
		EPSG:            raw.STAC.EPSG,
		Projected:       raw.STAC.ProjJSON.Type == "ProjectedCRS",
		WGS84ExtentJSON: string(raw.WGS84Extent),
		PixelSizeM:      pixelM,
	}, nil
}

// Downsample writes a copy of src reduced by `factor` in each dimension (1/factor² the pixels) to
// dst, via `gdal_translate -outsize`. Used to build the sonar overview pyramid: each coarse level
// has far fewer native tiles, so a low-zoom render unions a handful instead of thousands. average
// resampling keeps the imagery smooth.
func Downsample(ctx context.Context, src, dst string, factor int) error {
	outPct := fmtPct(factor)
	cmd := exec.CommandContext(ctx, "gdal_translate", "-q", "-of", "GTiff", // #nosec G204 -- fixed program; the arguments are a server-side staging path and integers
		"-r", "average", "-outsize", outPct, outPct, src, dst)
	var errBuf bytes.Buffer
	cmd.Stderr = &errBuf
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("gdal_translate -outsize %s (factor %d): %w (%s)", outPct, factor, err, errBuf.String())
	}
	return nil
}

// fmtPct renders 100/factor as a percentage string with enough precision for gdal_translate
// (e.g. factor 64 → "1.5625%").
func fmtPct(factor int) string {
	return strconv.FormatFloat(100.0/float64(factor), 'f', -1, 64) + "%"
}

// Window extracts a w×h pixel window at (x,y) from path as a self-contained, georeferenced
// GeoTIFF (its geotransform is shifted to the window origin, so ST_FromGDALRaster places it
// correctly). Streamed to stdout — no temp file per window. Memory ≈ one window.
func Window(ctx context.Context, path string, x, y, w, h int) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "gdal_translate", "-q", "-of", "GTiff", // #nosec G204 -- fixed program; the arguments are a server-side staging path and integers
		"-srcwin", strconv.Itoa(x), strconv.Itoa(y), strconv.Itoa(w), strconv.Itoa(h),
		path, "/vsistdout/")
	var out, errBuf bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("gdal_translate srcwin %d,%d %dx%d: %w (%s)", x, y, w, h, err, errBuf.String())
	}
	return out.Bytes(), nil
}
