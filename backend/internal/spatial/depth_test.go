package spatial_test

import (
	"context"
	"math"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// buildGeoTIFF renders a small single-band GeoTIFF entirely in the DB (as superuser, so the
// GDAL drivers are available) and returns the raw bytes. The raster is `w`x`h` cells, pixel
// size `pixel` (square, north-up), band 32BF filled with `fill`, anchored at (originX,originY)
// in SRID `srid`. A shallowBlock {x0,y0,nx,ny,val} optionally overwrites a rectangular patch
// with `val` (1-based cell coordinates), used to seed a known shallow (max-elevation) cell.
type shallowBlock struct {
	x0, y0, nx, ny int
	val            float64
}

func buildGeoTIFF(t *testing.T, pool *pgxpool.Pool, w, h int, originX, originY, pixel, fill float64, srid int, block *shallowBlock) []byte {
	t.Helper()
	ctx := context.Background()
	base := `ST_AddBand(ST_MakeEmptyRaster($1::int, $2::int, $3::float8, $4::float8, $5::float8, -$5::float8, 0, 0, $6::int), '32BF'::text, $7::float8, NULL)`
	rast := base
	args := []any{w, h, originX, originY, pixel, srid, fill}
	if block != nil {
		// ST_SetValue per cell over the block (arg shapes for ST_SetValues are fiddly; a
		// small explicit loop keeps the shallow patch unambiguous).
		for dy := 0; dy < block.ny; dy++ {
			for dx := 0; dx < block.nx; dx++ {
				rast = "ST_SetValue(" + rast + ", 1, $" + itoa(len(args)+1) + "::int, $" + itoa(len(args)+2) + "::int, $" + itoa(len(args)+3) + "::float8)"
				args = append(args, block.x0+dx, block.y0+dy, block.val)
			}
		}
	}
	var out []byte
	q := "SELECT ST_AsGDALRaster(" + rast + ", 'GTiff')"
	if err := pool.QueryRow(ctx, q, args...).Scan(&out); err != nil {
		t.Fatalf("build GeoTIFF: %v", err)
	}
	if len(out) == 0 {
		t.Fatal("build GeoTIFF: empty bytes")
	}
	return out
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

func seedDepthTenant(t *testing.T, superDSN, slug, name string) (uuid.UUID, *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	var tid uuid.UUID
	if err := pool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ($1,$2) RETURNING id`, slug, name).Scan(&tid); err != nil {
		t.Fatal(err)
	}
	return tid, pool
}

func TestDepthIngest(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatal(err)
	}

	tid, superPool := seedDepthTenant(t, superDSN, "depth", "Depth Harbor")

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(appPool.Close)
	svc := spatial.NewService(db.NewStore(appPool))

	// A 20x20 0.5m raster at a Provincetown UTM origin (SRID 6348, NAVD88 elevations),
	// filled -6.0 (deep), with a 4x4 shallow block at -2.0 (the shallowest = max elevation).
	const offset = -1.45
	tif := buildGeoTIFF(t, superPool, 20, 20, 402000, 4655600, 0.5, -6.0, 6348,
		&shallowBlock{x0: 2, y0: 2, nx: 4, ny: 4, val: -2.0})

	got, err := svc.IngestDepthSurvey(ctx, tid, tif, "Test survey", "NAVD88", offset)
	if err != nil {
		t.Fatalf("IngestDepthSurvey: %v", err)
	}

	if got.SourceSrid != 6348 {
		t.Errorf("SourceSrid = %d, want 6348", got.SourceSrid)
	}
	if got.LowWaterOffsetM != offset {
		t.Errorf("LowWaterOffsetM = %v, want %v", got.LowWaterOffsetM, offset)
	}
	// min_depth_m = offset - max_elev = -1.45 - (-2.0) = 0.55 (shallowest)
	if d := math.Abs(got.MinDepthM - 0.55); d > 1e-6 {
		t.Errorf("MinDepthM = %v, want ~0.55", got.MinDepthM)
	}
	// max_depth_m = offset - min_elev = -1.45 - (-6.0) = 4.55 (deepest)
	if d := math.Abs(got.MaxDepthM - 4.55); d > 1e-6 {
		t.Errorf("MaxDepthM = %v, want ~4.55", got.MaxDepthM)
	}
	if d := math.Abs(got.PixelSizeM - 0.5); d > 1e-6 {
		t.Errorf("PixelSizeM = %v, want ~0.5", got.PixelSizeM)
	}
	if got.ExtentGeoJSON == "" {
		t.Error("ExtentGeoJSON is empty, want a polygon")
	}
	if got.Name != "Test survey" {
		t.Errorf("Name = %q, want %q", got.Name, "Test survey")
	}
	if got.VerticalDatum != "NAVD88" {
		t.Errorf("VerticalDatum = %q, want NAVD88", got.VerticalDatum)
	}

	// Tiles were written for the survey.
	tileCount := func() int {
		var n int
		if err := superPool.QueryRow(ctx,
			`SELECT count(*) FROM depth_raster_tiles WHERE survey_id=$1`, got.ID).Scan(&n); err != nil {
			t.Fatalf("count tiles: %v", err)
		}
		return n
	}
	if n := tileCount(); n < 1 {
		t.Fatalf("depth_raster_tiles has %d rows for survey, want >=1", n)
	}

	// GetDepthSurvey returns it.
	ds, exists, err := svc.GetDepthSurvey(ctx, tid)
	if err != nil {
		t.Fatalf("GetDepthSurvey: %v", err)
	}
	if !exists {
		t.Fatal("GetDepthSurvey exists=false, want true")
	}
	if ds.ID != got.ID {
		t.Errorf("GetDepthSurvey ID = %v, want %v", ds.ID, got.ID)
	}

	// DeleteDepthSurvey removes the survey and cascades the tiles.
	if err := svc.DeleteDepthSurvey(ctx, tid); err != nil {
		t.Fatalf("DeleteDepthSurvey: %v", err)
	}
	if _, exists, err := svc.GetDepthSurvey(ctx, tid); err != nil {
		t.Fatalf("GetDepthSurvey after delete: %v", err)
	} else if exists {
		t.Fatal("GetDepthSurvey after delete exists=true, want false")
	}
	if n := tileCount(); n != 0 {
		t.Fatalf("depth_raster_tiles has %d rows after delete, want 0 (cascade)", n)
	}
}

func TestDepthIngestRejectsGeographicCRS(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatal(err)
	}

	tid, superPool := seedDepthTenant(t, superDSN, "depth-geo", "Geo Harbor")

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(appPool.Close)
	svc := spatial.NewService(db.NewStore(appPool))

	// A raster in a GEOGRAPHIC CRS (4326, degrees) must be rejected.
	tif := buildGeoTIFF(t, superPool, 10, 10, -70.18, 41.05, 0.0001, -6.0, 4326, nil)

	if _, err := svc.IngestDepthSurvey(ctx, tid, tif, "Bad survey", "NAVD88", -1.45); err == nil {
		t.Fatal("IngestDepthSurvey accepted a geographic-CRS raster, want ErrBadSurvey")
	} else if err != spatial.ErrBadSurvey {
		t.Fatalf("IngestDepthSurvey err = %v, want ErrBadSurvey", err)
	}
}
