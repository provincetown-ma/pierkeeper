// Package raster wraps the GDAL CLI (gdalinfo / gdal_translate) so the server can read a large
// GeoTIFF in memory-flat spatial WINDOWS — the basis of the async, windowed sonar ingest. The
// app image ships the GDAL binaries (see backend/Dockerfile); the worker shells out per window.
package raster

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strconv"
)

// Info is the subset of `gdalinfo -json` the ingest needs.
type Info struct {
	Width, Height   int
	Bands           int
	EPSG            int    // source CRS authority code (stac.proj:epsg)
	Projected       bool   // a projected/metric CRS (vs geographic degrees)
	WGS84ExtentJSON string // the 4326 extent as a GeoJSON polygon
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
	out, err := exec.CommandContext(ctx, "gdalinfo", "-json", path).Output()
	if err != nil {
		return Info{}, fmt.Errorf("gdalinfo: %w", err)
	}
	var raw struct {
		Size        []int             `json:"size"`
		Bands       []json.RawMessage `json:"bands"`
		WGS84Extent json.RawMessage   `json:"wgs84Extent"`
		STAC        struct {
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
	return Info{
		Width:           raw.Size[0],
		Height:          raw.Size[1],
		Bands:           len(raw.Bands),
		EPSG:            raw.STAC.EPSG,
		Projected:       raw.STAC.ProjJSON.Type == "ProjectedCRS",
		WGS84ExtentJSON: string(raw.WGS84Extent),
	}, nil
}

// Window extracts a w×h pixel window at (x,y) from path as a self-contained, georeferenced
// GeoTIFF (its geotransform is shifted to the window origin, so ST_FromGDALRaster places it
// correctly). Streamed to stdout — no temp file per window. Memory ≈ one window.
func Window(ctx context.Context, path string, x, y, w, h int) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "gdal_translate", "-q", "-of", "GTiff",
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
