package api_test

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/towns"
)

// importTowns loads the three-town fixture of internal/towns (Provincetown, Truro and
// Wellfleet) and returns a superuser pool for checks.
func importTowns(t *testing.T, e *env) *pgxpool.Pool {
	t.Helper()
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := towns.Sync(ctx, pool, os.DirFS("../towns/testdata"), "three-towns.geojson.gz"); err != nil {
		t.Fatalf("import the towns: %v", err)
	}
	return pool
}

type townsBody struct {
	Type     string `json:"type"`
	Features []struct {
		ID       string `json:"id"`
		Geometry struct {
			Type string `json:"type"`
		} `json:"geometry"`
		Properties map[string]any `json:"properties"`
	} `json:"features"`
}

// props returns the properties of one town, by geoid.
func (b townsBody) props(t *testing.T, geoid string) map[string]any {
	t.Helper()
	for _, f := range b.Features {
		if f.ID == geoid {
			return f.Properties
		}
	}
	t.Fatalf("town %s is missing", geoid)
	return nil
}

// GET /towns answers at the root and in a town: GeoJSON, gzip when the client accepts it,
// and a five-minute browser cache. A town that no municipality links has no slug.
func TestTownsGeoJSON(t *testing.T) {
	e := setupAPI(t)
	importTowns(t, e)
	for _, town := range []string{"", "ptown"} {
		r := e.client(t, town).get("/api/v1/towns")
		if r.StatusCode != 200 {
			t.Fatalf("%q: GET /towns = %d", town, r.StatusCode)
		}
		if got := r.Header.Get("Cache-Control"); got != "public, max-age=300" {
			t.Fatalf("%q: Cache-Control = %q", town, got)
		}
		if !r.Uncompressed {
			t.Fatalf("%q: the client accepts gzip, so the body must be gzip", town)
		}
		var b townsBody
		decode(t, r, &b)
		if b.Type != "FeatureCollection" || len(b.Features) != 3 {
			t.Fatalf("%q: %s with %d features", town, b.Type, len(b.Features))
		}
		for _, f := range b.Features {
			if f.Geometry.Type != "MultiPolygon" {
				t.Fatalf("%s: geometry %s", f.ID, f.Geometry.Type)
			}
		}
		p := b.props(t, "2500155500")
		if p["name"] != "Provincetown" || p["state"] != "MA" || p["geoid"] != "2500155500" {
			t.Fatalf("Provincetown: %v", p)
		}
		if _, linked := p["slug"]; linked {
			t.Fatalf("an unlinked town has a slug: %v", p)
		}
	}

	// A client that does not accept gzip gets plain JSON.
	c := e.client(t, "")
	c.header("Accept-Encoding", "identity")
	r := c.get("/api/v1/towns")
	if r.StatusCode != 200 || r.Header.Get("Content-Encoding") != "" {
		t.Fatalf("identity: %d, Content-Encoding %q", r.StatusCode, r.Header.Get("Content-Encoding"))
	}
	var b townsBody
	decode(t, r, &b)
	if len(b.Features) != 3 {
		t.Fatalf("identity: %d features", len(b.Features))
	}
}
