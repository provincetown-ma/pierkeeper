package api_test

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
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
		if got := r.Header.Get("Cache-Control"); got != "private, max-age=300" {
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

	// The raw response: a client that sets Accept-Encoding by hand sees the headers that the
	// transport otherwise removes.
	raw := e.client(t, "")
	raw.header("Accept-Encoding", "gzip")
	r := raw.get("/api/v1/towns")
	if r.StatusCode != 200 || r.Header.Get("Content-Encoding") != "gzip" {
		t.Fatalf("gzip: %d, Content-Encoding %q", r.StatusCode, r.Header.Get("Content-Encoding"))
	}
	if v := strings.Join(r.Header.Values("Vary"), ","); !strings.Contains(v, "Accept-Encoding") {
		t.Fatalf("Vary = %q, want Accept-Encoding", v)
	}
	zr, err := gzip.NewReader(r.Body)
	if err != nil {
		t.Fatalf("gzip body: %v", err)
	}
	var gb townsBody
	if err := json.NewDecoder(zr).Decode(&gb); err != nil || len(gb.Features) != 3 {
		t.Fatalf("gzip body: %d features (%v)", len(gb.Features), err)
	}
	_ = r.Body.Close()

	// A client that does not accept gzip gets plain JSON.
	c := e.client(t, "")
	c.header("Accept-Encoding", "identity")
	r = c.get("/api/v1/towns")
	if r.StatusCode != 200 || r.Header.Get("Content-Encoding") != "" {
		t.Fatalf("identity: %d, Content-Encoding %q", r.StatusCode, r.Header.Get("Content-Encoding"))
	}
	var b townsBody
	decode(t, r, &b)
	if len(b.Features) != 3 {
		t.Fatalf("identity: %d features", len(b.Features))
	}
}

type townRef struct {
	Geoid            string  `json:"geoid"`
	Name             string  `json:"name"`
	State            string  `json:"state"`
	Website          *string `json:"website"`
	MunicipalitySlug *string `json:"municipalitySlug"`
}

type refusalBody struct {
	Message string `json:"message"`
	Field   string `json:"field"`
}

// The console searches the towns, links a municipality to one (audited, in the feed, on the
// map at once), refuses a second municipality, an unknown town and a bad website, and removes
// the link without losing the website.
func TestConsoleLinksATown(t *testing.T) {
	ctx := context.Background()
	e := setupAPI(t)
	pool := importTowns(t, e)
	sa := e.superAdmin(t)
	ptown := "/api/v1/admin/tenants/" + e.tenantA.String() + "/town"
	latestFeed := func() string {
		t.Helper()
		var summary string
		if err := pool.QueryRow(ctx, `SELECT summary FROM activity_feed
			WHERE tenant_id = $1 AND kind = 'setup.municipality' ORDER BY id DESC LIMIT 1`, e.tenantA).Scan(&summary); err != nil {
			t.Fatal(err)
		}
		return summary
	}

	// Search by "name, state". A short query is refused on the field q.
	var found []townRef
	decodeStatus(t, sa.get("/api/v1/admin/towns?q=Provincetown%2C+MA"), 200, &found)
	if len(found) != 1 || found[0].Geoid != "2500155500" || found[0].MunicipalitySlug != nil {
		t.Fatalf("search: %+v", found)
	}
	var refusal refusalBody
	decodeStatus(t, sa.get("/api/v1/admin/towns?q=p"), 400, &refusal)
	if refusal.Field != "q" {
		t.Fatalf("short query: %+v", refusal)
	}

	// Link Provincetown with its website.
	var d struct {
		Town *townRef `json:"town"`
	}
	decodeStatus(t, sa.put(ptown, obj("townGeoid", "2500155500", "website", "https://www.provincetown-ma.gov")), 200, &d)
	if d.Town == nil || d.Town.Name != "Provincetown" || d.Town.Website == nil || *d.Town.Website != "https://www.provincetown-ma.gov" {
		t.Fatalf("detail town: %+v", d.Town)
	}
	// lastAudit returns the action and previousTownGeoid of the newest audit row of Provincetown.
	lastAudit := func() (string, *string) {
		t.Helper()
		var action string
		var previous *string
		if err := pool.QueryRow(ctx, `SELECT action, detail->>'previousTownGeoid' FROM platform_audit_log
			WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`, e.tenantA).Scan(&action, &previous); err != nil {
			t.Fatal(err)
		}
		return action, previous
	}
	if action, previous := lastAudit(); action != "tenant.town" || previous != nil {
		t.Fatalf("audit: action %q, previousTownGeoid %v", action, previous)
	}
	if s := latestFeed(); !strings.Contains(s, "linked the municipality to its town on the map") {
		t.Fatalf("feed: %q", s)
	}

	// The map shows the link at once: the console clears the cache.
	var b townsBody
	decodeStatus(t, e.client(t, "").get("/api/v1/towns"), 200, &b)
	p := b.props(t, "2500155500")
	if p["slug"] != "ptown" || p["municipality"] != "Provincetown" || p["color"] != "#0ea5e9" || p["website"] != "https://www.provincetown-ma.gov" {
		t.Fatalf("linked town on the map: %v", p)
	}

	// One town, one municipality. The search shows who uses it.
	var glou uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM tenants WHERE slug = 'glou'`).Scan(&glou); err != nil {
		t.Fatal(err)
	}
	glouTown := "/api/v1/admin/tenants/" + glou.String() + "/town"
	decodeStatus(t, sa.put(glouTown, obj("townGeoid", "2500155500")), 409, &refusal)
	if refusal.Field != "townGeoid" {
		t.Fatalf("taken town: %+v", refusal)
	}
	decodeStatus(t, sa.get("/api/v1/admin/towns?q=provincetown"), 200, &found)
	if len(found) != 1 || found[0].MunicipalitySlug == nil || *found[0].MunicipalitySlug != "ptown" {
		t.Fatalf("search after the link: %+v", found)
	}

	// An unknown town, a bad website and an unknown municipality.
	decodeStatus(t, sa.put(glouTown, obj("townGeoid", "2599999999")), 400, &refusal)
	if refusal.Field != "townGeoid" {
		t.Fatalf("unknown town: %+v", refusal)
	}
	decodeStatus(t, sa.put(glouTown, obj("townGeoid", "2500170605", "website", "ftp://truro.org")), 400, &refusal)
	if refusal.Field != "website" {
		t.Fatalf("bad website: %+v", refusal)
	}
	if r := sa.put("/api/v1/admin/tenants/"+uuid.NewString()+"/town", obj("townGeoid", "2500170605")); r.StatusCode != 404 {
		t.Fatalf("unknown municipality: %d", r.StatusCode)
	}

	// Remove the link: the town keeps its website.
	d.Town = nil
	decodeStatus(t, sa.put(ptown, obj("townGeoid", nil)), 200, &d)
	if d.Town != nil {
		t.Fatalf("after the removal, town = %+v", d.Town)
	}
	var website *string
	if err := pool.QueryRow(ctx, `SELECT website FROM towns WHERE geoid = '2500155500'`).Scan(&website); err != nil || website == nil {
		t.Fatalf("the town lost its website (%v)", err)
	}
	if s := latestFeed(); !strings.Contains(s, "removed the link between the municipality and its town on the map") {
		t.Fatalf("feed: %q", s)
	}
	if action, previous := lastAudit(); action != "tenant.town.remove" || previous == nil || *previous != "2500155500" {
		t.Fatalf("removal audit: action %q, previousTownGeoid %v", action, previous)
	}

	// Link again with an empty website: that clears it.
	decodeStatus(t, sa.put(ptown, obj("townGeoid", "2500155500", "website", "")), 200, &d)
	if d.Town == nil || d.Town.Website != nil {
		t.Fatalf("an empty website must clear it: %+v", d.Town)
	}

	// The console's branding save changes the name on the map at once.
	if r := sa.patch("/api/v1/admin/tenants/"+e.tenantA.String(), obj("name", "Provincetown Harbor")); r.StatusCode != 200 {
		t.Fatalf("rename: %d", r.StatusCode)
	}
	decodeStatus(t, e.client(t, "").get("/api/v1/towns"), 200, &b)
	if p := b.props(t, "2500155500"); p["municipality"] != "Provincetown Harbor" {
		t.Fatalf("the map does not show the new name: %v", p)
	}

	// A link that replaces another records the previous town.
	decodeStatus(t, sa.put(ptown, obj("townGeoid", "2500170605")), 200, &d)
	if action, previous := lastAudit(); action != "tenant.town" || previous == nil || *previous != "2500155500" {
		t.Fatalf("replacement audit: action %q, previousTownGeoid %v", action, previous)
	}
}
