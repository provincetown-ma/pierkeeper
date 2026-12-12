package api_test

import (
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestChartSearchEndpoint(t *testing.T) {
	ctx := context.Background()
	e := setupAPI(t)
	pool := importTowns(t, e)

	var hiddenTenant uuid.UUID
	if err := pool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('hidden-cove', 'Hidden Cove') RETURNING id`).Scan(&hiddenTenant); err != nil {
		t.Fatal(err)
	}

	for _, stmt := range []struct {
		query string
		args  []any
	}{
		{`UPDATE tenants SET town_geoid = '2500155500' WHERE id = $1`, []any{e.tenantA}},
		{`INSERT INTO harbor_settings (tenant_id, ownership_visibility) VALUES ($1, 'occupancy_only')`, []any{e.tenantA}},
		{`INSERT INTO harbor_settings (tenant_id, ownership_visibility) VALUES ($1, 'fully_hidden')`, []any{hiddenTenant}},
		{
			`INSERT INTO harbors (tenant_id, name, geom) VALUES ($1, 'MacMillan Harbor', ST_Multi(ST_GeomFromText('POLYGON((-70.19 42.04,-70.17 42.04,-70.17 42.06,-70.19 42.06,-70.19 42.04))',4326)))`,
			[]any{e.tenantA},
		},
		{
			`INSERT INTO moorings (tenant_id, geom, status, label, vessel_name, holder_name, permit_number) VALUES ($1, ST_GeomFromText('POINT(-70.181 42.049)',4326), 'assigned', 'M-101', 'Kestrel', 'Olive Owner', 'PT-99')`,
			[]any{e.tenantA},
		},
		{
			`INSERT INTO moorings (tenant_id, geom, status, label) VALUES ($1, ST_GeomFromText('POINT(-70.182 42.050)',4326), 'expired', 'M-102')`,
			[]any{e.tenantA},
		},
		{
			`INSERT INTO moorings (tenant_id, geom, status, label) VALUES ($1, ST_GeomFromText('POINT(-70.500 42.300)',4326), 'available', 'M-103')`,
			[]any{hiddenTenant},
		},
	} {
		if _, err := pool.Exec(ctx, stmt.query, stmt.args...); err != nil {
			t.Fatalf("seed chart search: %v", err)
		}
	}

	// Blank query returns empty lists cleanly.
	var blank struct {
		Harbors  []any `json:"harbors"`
		Moorings []any `json:"moorings"`
	}
	decodeStatus(t, e.client(t, "").get("/api/v1/chart/search?q=%20"), 200, &blank)
	if len(blank.Harbors) != 0 || len(blank.Moorings) != 0 {
		t.Fatalf("blank query should return empty lists, got %+v", blank)
	}

	// Anonymous search works at root and inside a town context.
	for _, town := range []string{"", "ptown"} {
		resp := e.client(t, town).get("/api/v1/chart/search?q=M-")
		if resp.StatusCode != 200 {
			t.Fatalf("%q: GET /chart/search?q=M- = %d", town, resp.StatusCode)
		}
		raw, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		bodyText := string(raw)
		for _, forbidden := range []string{"Kestrel", "Olive Owner", "PT-99", "M-102", "ownerName", "vesselName"} {
			if strings.Contains(bodyText, forbidden) {
				t.Fatalf("%q: response leaked %q: %s", town, forbidden, bodyText)
			}
		}

		var got struct {
			Harbors []struct {
				ID         string  `json:"id"`
				Name       string  `json:"name"`
				TenantSlug string  `json:"tenantSlug"`
				TenantName string  `json:"tenantName"`
				State      *string `json:"state"`
				Lng        float64 `json:"lng"`
				Lat        float64 `json:"lat"`
			} `json:"harbors"`
			Moorings []struct {
				ID         string  `json:"id"`
				Label      string  `json:"label"`
				Status     *string `json:"status"`
				TenantSlug string  `json:"tenantSlug"`
				TenantName string  `json:"tenantName"`
				State      *string `json:"state"`
				Lng        float64 `json:"lng"`
				Lat        float64 `json:"lat"`
			} `json:"moorings"`
		}
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Fatal(err)
		}
		if len(got.Harbors) != 0 {
			t.Fatalf("%q: expected 0 harbors for M-, got %+v", town, got.Harbors)
		}
		if len(got.Moorings) != 2 {
			t.Fatalf("%q: expected 2 visible moorings, got %+v", town, got.Moorings)
		}
		if got.Moorings[0].Label != "M-101" || got.Moorings[0].Status == nil || *got.Moorings[0].Status != "assigned" {
			t.Fatalf("%q: expected M-101 assigned, got %+v", town, got.Moorings[0])
		}
		if got.Moorings[1].Label != "M-103" || got.Moorings[1].Status != nil {
			t.Fatalf("%q: expected M-103 with omitted status, got %+v", town, got.Moorings[1])
		}

		var harborGot struct {
			Harbors []struct {
				ID         string  `json:"id"`
				Name       string  `json:"name"`
				TenantSlug string  `json:"tenantSlug"`
				TenantName string  `json:"tenantName"`
				State      *string `json:"state"`
				Lng        float64 `json:"lng"`
				Lat        float64 `json:"lat"`
			} `json:"harbors"`
		}
		decodeStatus(t, e.client(t, town).get("/api/v1/chart/search?q=MacMillan"), 200, &harborGot)
		if len(harborGot.Harbors) != 1 || harborGot.Harbors[0].Name != "MacMillan Harbor" {
			t.Fatalf("%q: unexpected harbors %+v", town, harborGot.Harbors)
		}
		if harborGot.Harbors[0].State == nil || *harborGot.Harbors[0].State != "MA" {
			t.Fatalf("%q: expected state MA, got %v", town, harborGot.Harbors[0].State)
		}
	}
}
