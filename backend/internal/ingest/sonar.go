// Package ingest runs the async, windowed raster ingest: a background worker claims ingest_jobs,
// pulls the staged upload, and ingests it into Postgres in memory-flat spatial windows via GDAL —
// so neither the server nor the DB ever holds the whole (multi-GB) raster.
package ingest

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/raster"
)

// ErrBadRaster is returned when the uploaded file isn't a usable projected/metric raster.
var ErrBadRaster = errors.New("unusable raster: needs a projected (metric) CRS")

// windowPx is the source-pixel size of each ingest window. A 2048² RGB window is ~12 MB — small
// enough to keep both the gdal_translate read and the per-window ST_Tile flat in memory.
const windowPx = 2048

// IngestSonarWindowed ingests a local GeoTIFF as the tenant's sonar survey, reading it in windows
// (constant memory) and tiling each window into sonar_raster_tiles. The survey is built INACTIVE
// and flipped active only on full success, so the map never shows a partial backdrop. onProgress
// (optional) reports (windowsDone, windowsTotal) for the job's progress bar. Returns the new
// survey id; on failure the partial inactive survey is cleaned up and the prior active one stays.
func IngestSonarWindowed(ctx context.Context, store *db.Store, tenantID uuid.UUID, localPath, name string, onProgress func(done, total int)) (uuid.UUID, error) {
	info, err := raster.GDALInfo(ctx, localPath)
	if err != nil {
		return uuid.Nil, err
	}
	if !info.Projected || info.EPSG == 0 || info.Bands < 1 {
		return uuid.Nil, ErrBadRaster
	}

	// Window grid (clamped at the right/bottom edges).
	type win struct{ x, y, w, h int }
	var wins []win
	for y := 0; y < info.Height; y += windowPx {
		h := windowPx
		if y+h > info.Height {
			h = info.Height - y
		}
		for x := 0; x < info.Width; x += windowPx {
			w := windowPx
			if x+w > info.Width {
				w = info.Width - x
			}
			wins = append(wins, win{x, y, w, h})
		}
	}
	total := len(wins)
	if onProgress != nil {
		onProgress(0, total)
	}

	// Create the (inactive) survey row. Clear any leftover inactive survey from a prior failed run
	// first; the current active survey stays visible during this ingest.
	var surveyID uuid.UUID
	if err := store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if e := q.DeleteInactiveSonarSurveys(ctx); e != nil {
			return e
		}
		row, e := q.InsertSonarSurveyInactive(ctx, gen.InsertSonarSurveyInactiveParams{
			TenantID: tenantID, Name: name, SourceSrid: int32(info.EPSG), Extent: info.WGS84ExtentJSON,
		})
		if e != nil {
			return e
		}
		surveyID = row.ID
		return nil
	}); err != nil {
		return uuid.Nil, err
	}

	// Tile each window into the survey, one tx per window (flat memory + visible progress).
	if err := func() error {
		for i, wn := range wins {
			blob, e := raster.Window(ctx, localPath, wn.x, wn.y, wn.w, wn.h)
			if e != nil {
				return fmt.Errorf("window %d/%d: %w", i+1, total, e)
			}
			if e := store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
				return q.TileSonarSurvey(ctx, gen.TileSonarSurveyParams{TenantID: tenantID, SurveyID: surveyID, Data: blob})
			}); e != nil {
				return fmt.Errorf("tile window %d/%d: %w", i+1, total, e)
			}
			if onProgress != nil {
				onProgress(i+1, total)
			}
		}
		// Success: drop every other survey (the prior active one) and flip this one active.
		return store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
			if e := q.DeleteSonarSurveysExcept(ctx, surveyID); e != nil {
				return e
			}
			return q.ActivateSonarSurvey(ctx, surveyID)
		})
	}(); err != nil {
		// Clean up the partial inactive survey; the prior active survey is untouched.
		_ = store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
			return q.DeleteSonarSurveyByID(ctx, surveyID)
		})
		return uuid.Nil, err
	}

	return surveyID, nil
}
