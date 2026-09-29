package api_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/applications"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/documents"
	"github.com/arelenglish/harbor_master/backend/internal/finance"
	"github.com/arelenglish/harbor_master/backend/internal/ingest"
	"github.com/arelenglish/harbor_master/backend/internal/permits"
	"github.com/arelenglish/harbor_master/backend/internal/platform"
	"github.com/arelenglish/harbor_master/backend/internal/profile"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/storage"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
)

// testIngestService builds an ingest service backed by a throwaway filesystem staging dir, for
// the e2e harnesses that construct a full api.Server.
func testIngestService(t *testing.T, store *db.Store) *ingest.Service {
	t.Helper()
	blob, err := storage.New(config.Config{StagingDir: t.TempDir()})
	if err != nil {
		t.Fatalf("storage: %v", err)
	}
	return ingest.NewService(store, blob)
}

func testDocumentsService(t *testing.T, store *db.Store) *documents.Service {
	t.Helper()
	blob, err := storage.New(config.Config{StagingDir: t.TempDir()})
	if err != nil {
		t.Fatalf("storage: %v", err)
	}
	return documents.NewService(store, blob)
}

func TestTenantEndpointResolvesByHost(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatalf("super pool: %v", err)
	}
	defer superPool.Close()
	if _, err := superPool.Exec(ctx, `
		INSERT INTO tenants (slug,name,primary_color) VALUES ('ptown','Provincetown Harbor','#0ea5e9');
		INSERT INTO tenant_domains (tenant_id,hostname,is_primary)
		SELECT id,'provincetown.localhost',true FROM tenants WHERE slug='ptown';`); err != nil {
		t.Fatalf("seed: %v", err)
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatalf("app pool: %v", err)
	}
	defer appPool.Close()

	sqlDB, err := sql.Open("pgx", testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()

	store := db.NewStore(appPool)
	sessions := auth.NewSessionManager(sqlDB, false)
	authsvc := auth.NewService(store, auth.LogMailer{}, func(host, path, raw string) string { return host + path })
	resolver := tenancy.NewHostResolver(api.NewLookup(store), "harbor.app")
	h := api.NewRouter(api.NewServer(store, authsvc, sessions, spatial.NewService(store), applications.NewService(store, auth.LogMailer{}, func(host string) string { return "http://" + host + "/reset" }, billing.NewService(store)), platform.NewService(store, permits.NewService(store), vessels.NewService(store), profile.NewService(store)), permits.NewService(store), billing.NewService(store), vessels.NewService(store), profile.NewService(store), testIngestService(t, store), testDocumentsService(t, store), finance.NewService(store, finance.NewFakeProvider()), "test-webhook-secret", "stripe-test-secret"), resolver, sessions, store, nil, "", "", nil)

	// Health is reachable without a tenant.
	healthReq := httptest.NewRequest("GET", "http://harbor.app/api/v1/health", nil)
	healthReq.Host = "harbor.app"
	healthRR := httptest.NewRecorder()
	h.ServeHTTP(healthRR, healthReq)
	if healthRR.Code != http.StatusOK {
		t.Fatalf("health: got %d", healthRR.Code)
	}

	// Tenant host resolves and returns that tenant's theme.
	req := httptest.NewRequest("GET", "http://provincetown.localhost/api/v1/tenant", nil)
	req.Host = "provincetown.localhost"
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("tenant host: got %d", rr.Code)
	}
	var body struct {
		Name  string `json:"name"`
		Theme struct {
			PrimaryColor string `json:"primaryColor"`
		} `json:"theme"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Name != "Provincetown Harbor" || body.Theme.PrimaryColor != "#0ea5e9" {
		t.Fatalf("unexpected tenant body: %+v", body)
	}

	// Platform apex -> 404 on a tenant-only route (RequireTenant).
	req2 := httptest.NewRequest("GET", "http://harbor.app/api/v1/tenant", nil)
	req2.Host = "harbor.app"
	rr2 := httptest.NewRecorder()
	h.ServeHTTP(rr2, req2)
	if rr2.Code != http.StatusNotFound {
		t.Fatalf("apex: expected 404, got %d", rr2.Code)
	}
}
