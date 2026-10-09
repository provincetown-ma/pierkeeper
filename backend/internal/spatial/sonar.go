package spatial

import (
	"context"
	"errors"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// SonarSurvey is the tenant's active side-scan sonar imagery mosaic — a display-only RGB backdrop
// (no datum/offset/depth-range; it does NOT feed placement validation, unlike DepthSurvey).
type SonarSurvey struct {
	ID            uuid.UUID `json:"id"`
	Name          string    `json:"name"`
	SourceSrid    int       `json:"sourceSrid"`
	ExtentGeoJSON string    `json:"extentGeoJson"`
	CreatedAt     time.Time `json:"createdAt"`
}

// IngestSonarSurvey ingests an uploaded RGB sonar GeoTIFF (raw bytes) into the sonar tables,
// entirely in the DB (GDAL lives in the DB). It validates the CRS is projected/metric (else
// ErrBadSurvey), replaces the tenant's prior survey, and tiles the raster in its native CRS. All
// in one tenant tx. Mirrors IngestDepthSurvey, minus the datum/offset/depth-range bookkeeping.
func (s *Service) IngestSonarSurvey(ctx context.Context, tenantID uuid.UUID, data []byte, name string) (SonarSurvey, error) {
	var out SonarSurvey
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if e := q.SetDepthIngestTimeout(ctx); e != nil {
			return e
		}

		// Metadata + CRS validation (a sonar mosaic must be in a projected/metric CRS so tile
		// reprojection works, exactly like the bathymetry survey).
		meta, e := q.GdalRasterMeta(ctx, data)
		if e != nil {
			return e
		}
		if meta.Srid == 0 {
			return ErrBadSurvey
		}
		metric, e := s.sridIsMetric(ctx, int(meta.Srid))
		if e != nil {
			return e
		}
		if !metric {
			return ErrBadSurvey
		}

		// NODATA is diagnostic only — the render derives transparency from coverage, so we don't
		// persist this. Ignore the value (and any error) so a source without a declared NODATA is
		// not rejected.
		_, _ = q.SonarNoData(ctx, data)

		extent, e := q.GdalRasterExtentGeoJSON(ctx, data)
		if e != nil {
			return e
		}

		if e := q.DeleteSonarSurveysForTenant(ctx, tenantID); e != nil {
			return e
		}
		row, e := q.InsertSonarSurvey(ctx, gen.InsertSonarSurveyParams{
			TenantID: tenantID, Name: name, SourceSrid: meta.Srid, Extent: extent,
		})
		if e != nil {
			return e
		}

		if e := q.TileSonarSurvey(ctx, gen.TileSonarSurveyParams{TenantID: tenantID, SurveyID: row.ID, Data: data, Overview: 1}); e != nil {
			return e
		}

		out = SonarSurvey{
			ID: row.ID, Name: name, SourceSrid: int(meta.Srid),
			ExtentGeoJSON: extent, CreatedAt: row.CreatedAt.Time,
		}
		return nil
	})
	return out, err
}

// GetSonarSurvey returns the tenant's active sonar survey (exists=false when none).
func (s *Service) GetSonarSurvey(ctx context.Context, tenantID uuid.UUID) (SonarSurvey, bool, error) {
	var out SonarSurvey
	exists := false
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		r, e := q.GetSonarSurveyForTenant(ctx, tenantID)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil
		} else if e != nil {
			return e
		}
		exists = true
		out = SonarSurvey{
			ID: r.ID, Name: r.Name, SourceSrid: int(r.SourceSrid),
			ExtentGeoJSON: r.ExtentJson, CreatedAt: r.CreatedAt.Time,
		}
		return nil
	})
	return out, exists, err
}

// DeleteSonarSurvey removes the tenant's sonar survey (cascades its raster tiles).
func (s *Service) DeleteSonarSurvey(ctx context.Context, tenantID uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if e := q.DeleteSonarSurveysForTenant(ctx, tenantID); e != nil {
			return e
		}
		return recordSurvey(ctx, q, tenantID, "removed the sonar imagery", map[string]any{"survey": "sonar"})
	})
}

// RenderSonarTile renders one RGBA XYZ PNG tile (z/x/y, web-mercator) from the tenant's sonar
// raster. hasContent is false (png nil) when the tenant has no survey OR the tile is outside the
// survey coverage (no tiles intersect) — the caller serves a 204. Everything (clip/reproject/
// resample/alpha/PNG) runs in the DB; mirrors RenderDepthTile minus the colormap.
//
// It reads the OVERVIEW level matching the requested zoom (chooseSonarOverview), so a low-zoom
// render unions a handful of coarse tiles instead of thousands of full-res ones — the difference
// between a sub-second render and a multi-minute / out-of-memory failure on a large mosaic.
func (s *Service) RenderSonarTile(ctx context.Context, tenantID uuid.UUID, z, x, y int) (png []byte, hasContent bool, err error) {
	err = s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		ss, e := q.GetSonarSurveyForTenant(ctx, tenantID)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil // no survey → no content
		} else if e != nil {
			return e
		}

		overviews, e := q.ListSonarOverviews(ctx)
		if e != nil {
			return e
		}
		ov := chooseSonarOverview(z, y, ss.BasePixelSizeM, overviews)

		// Cheap guard: skip the (NULL-clip-fragile) render when no tiles intersect at this level.
		has, e := q.SonarTileHasContent(ctx, gen.SonarTileHasContentParams{
			Z: int32(z), X: int32(x), Y: int32(y), Srid: ss.SourceSrid, Overview: ov,
		})
		if e != nil {
			return e
		}
		if !has {
			return nil // outside coverage → no content
		}

		b, e := q.RenderSonarTile(ctx, gen.RenderSonarTileParams{
			Z: int32(z), X: int32(x), Y: int32(y), Srid: ss.SourceSrid, Overview: ov,
		})
		if e != nil {
			return e
		}
		if len(b) == 0 {
			return nil
		}
		png = b
		hasContent = true
		return nil
	})
	return png, hasContent, err
}

// chooseSonarOverview picks the overview factor to render at: the coarsest AVAILABLE level whose
// effective ground resolution (basePixelM × factor) is still at least as fine as the 256px web
// tile's resolution at this zoom + latitude. Coarser = fewer tiles to union = faster. Falls back
// to the finest available level when even that is coarser than the tile (very zoomed in), and to 1
// when nothing is recorded. `available` is ascending (ListSonarOverviews).
func chooseSonarOverview(z, y int, basePixelM float64, available []int32) int32 {
	if len(available) == 0 {
		return 1
	}
	const earthCircumferenceM = 40075016.686
	lat := tileCenterLatDeg(z, y)
	targetRes := earthCircumferenceM * math.Cos(lat*math.Pi/180) / math.Exp2(float64(z)) / 256.0
	ideal := 1.0
	if basePixelM > 0 {
		ideal = targetRes / basePixelM
	}
	chosen := available[0] // finest (smallest factor)
	for _, f := range available {
		if float64(f) <= ideal && f > chosen {
			chosen = f
		}
	}
	return chosen
}

// tileCenterLatDeg returns the latitude (degrees) of an XYZ tile's center (standard web-mercator
// inverse), used to size the tile's ground resolution for overview selection.
func tileCenterLatDeg(z, y int) float64 {
	n := math.Exp2(float64(z))
	latRad := math.Atan(math.Sinh(math.Pi * (1 - 2*(float64(y)+0.5)/n)))
	return latRad * 180 / math.Pi
}
