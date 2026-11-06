package towns_test

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"os"
	"testing"
	"testing/fstest"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/towns"
)

const fixture = "three-towns.geojson.gz" // Provincetown, Truro and Wellfleet (testdata)

// The harbor of Provincetown: open water, inside the town's Census polygon.
const ptownHarbor = `ST_SetSRID(ST_MakePoint(-70.175, 42.035), 4326)`

// migrated returns a pool on a new, migrated database with no towns, and its URL.
func migrated(t *testing.T) (*pgxpool.Pool, string) {
	t.Helper()
	dsn := testutil.RequirePostgis(t)
	if err := db.RunMigrations(dsn); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool, dsn
}

func TestSyncImportsANewFile(t *testing.T) {
	ctx := context.Background()
	pool, _ := migrated(t)
	res, err := towns.Sync(ctx, pool, os.DirFS("testdata"), fixture)
	if err != nil {
		t.Fatal(err)
	}
	if !res.Changed || res.Towns != 3 || len(res.SHA256) != 64 {
		t.Fatalf("result %+v", res)
	}
	var names string
	var simplified bool
	if err := pool.QueryRow(ctx, `SELECT string_agg(name, ',' ORDER BY name),
		bool_and(ST_Equals(display_geom, ST_Multi(ST_SimplifyPreserveTopology(geom, 0.001)))) FROM towns`).
		Scan(&names, &simplified); err != nil {
		t.Fatal(err)
	}
	if names != "Provincetown,Truro,Wellfleet" || !simplified {
		t.Fatalf("towns %q; display_geom is the simplified geom: %v", names, simplified)
	}
	var stored string
	if err := pool.QueryRow(ctx, `SELECT sha256 FROM towns_import`).Scan(&stored); err != nil || stored != res.SHA256 {
		t.Fatalf("stored hash %q (%v), want %q", stored, err, res.SHA256)
	}
	// The Census polygon is not clipped at the shore: Provincetown covers its harbor.
	var water bool
	if err := pool.QueryRow(ctx, `SELECT ST_Contains(geom, `+ptownHarbor+`) FROM towns WHERE geoid = '2500155500'`).
		Scan(&water); err != nil || !water {
		t.Fatalf("Provincetown must cover its harbor water (%v)", err)
	}
}

func TestSyncSkipsTheSameFile(t *testing.T) {
	ctx := context.Background()
	pool, _ := migrated(t)
	if _, err := towns.Sync(ctx, pool, os.DirFS("testdata"), fixture); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE towns SET updated_at = '2026-01-01'`); err != nil {
		t.Fatal(err)
	}
	res, err := towns.Sync(ctx, pool, os.DirFS("testdata"), fixture)
	if err != nil || res.Changed {
		t.Fatalf("second Sync: %+v %v; want no change", res, err)
	}
	var touched int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM towns WHERE updated_at <> '2026-01-01'`).Scan(&touched); err != nil || touched != 0 {
		t.Fatalf("%d towns changed (%v); an unchanged file must change nothing", touched, err)
	}
}

// renamed is the fixture with one town's name changed: a new file, with a new hash.
func renamed(t *testing.T, from, to string) fstest.MapFS {
	t.Helper()
	raw, err := os.ReadFile("testdata/" + fixture)
	if err != nil {
		t.Fatal(err)
	}
	zr, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	var fc map[string]any
	if err := json.Unmarshal(plain, &fc); err != nil {
		t.Fatal(err)
	}
	for _, f := range fc["features"].([]any) {
		p := f.(map[string]any)["properties"].(map[string]any)
		if p["name"] == from {
			p["name"] = to
		}
	}
	out, err := json.Marshal(fc)
	if err != nil {
		t.Fatal(err)
	}
	return fstest.MapFS{"changed.geojson.gz": {Data: gz(t, string(out))}}
}

// A new file updates the towns and keeps every website and every municipality's link.
func TestSyncKeepsWebsitesAndLinks(t *testing.T) {
	ctx := context.Background()
	pool, _ := migrated(t)
	first, err := towns.Sync(ctx, pool, os.DirFS("testdata"), fixture)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE towns SET website = 'https://www.provincetown-ma.gov' WHERE geoid = '2500155500'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO tenants (slug, name, town_geoid) VALUES ('provincetown', 'Provincetown Harbor', '2500155500')`); err != nil {
		t.Fatal(err)
	}

	res, err := towns.Sync(ctx, pool, renamed(t, "Truro", "Truro Town"), "changed.geojson.gz")
	if err != nil || !res.Changed || res.SHA256 == first.SHA256 {
		t.Fatalf("Sync of a new file: %+v %v", res, err)
	}
	var truro, website, link string
	if err := pool.QueryRow(ctx, `SELECT
		(SELECT name FROM towns WHERE geoid = '2500170605'),
		(SELECT website FROM towns WHERE geoid = '2500155500'),
		(SELECT town_geoid FROM tenants WHERE slug = 'provincetown')`).Scan(&truro, &website, &link); err != nil {
		t.Fatal(err)
	}
	if truro != "Truro Town" || website != "https://www.provincetown-ma.gov" || link != "2500155500" {
		t.Fatalf("truro %q, website %q, link %q", truro, website, link)
	}
}

// SyncURL imports the embedded file once: every New England town, coastal towns with water.
func TestSyncURLImportsTheEmbeddedFile(t *testing.T) {
	ctx := context.Background()
	pool, dsn := migrated(t)
	res, err := towns.SyncURL(ctx, dsn)
	if err != nil || !res.Changed || res.Towns < 1500 {
		t.Fatalf("SyncURL: %+v %v", res, err)
	}
	var n int
	var ptown, gloucester bool
	if err := pool.QueryRow(ctx, `SELECT count(*),
		bool_or(geoid = '2500155500' AND ST_Contains(geom, `+ptownHarbor+`)),
		bool_or(geoid = '2500926150' AND ST_Contains(geom, ST_SetSRID(ST_MakePoint(-70.67, 42.59), 4326)))
		FROM towns`).Scan(&n, &ptown, &gloucester); err != nil {
		t.Fatal(err)
	}
	if n != res.Towns || !ptown || !gloucester {
		t.Fatalf("%d towns (want %d); Provincetown harbor %v; Gloucester harbor %v", n, res.Towns, ptown, gloucester)
	}
	again, err := towns.SyncURL(ctx, dsn)
	if err != nil || again.Changed {
		t.Fatalf("second SyncURL: %+v %v; want no change", again, err)
	}
}
