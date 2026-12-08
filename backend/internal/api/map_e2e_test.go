package api_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/applications"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/compliance"
	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/documents"
	"github.com/arelenglish/harbor_master/backend/internal/finance"
	"github.com/arelenglish/harbor_master/backend/internal/ingest"
	"github.com/arelenglish/harbor_master/backend/internal/insurance"
	"github.com/arelenglish/harbor_master/backend/internal/messaging"
	"github.com/arelenglish/harbor_master/backend/internal/people"
	"github.com/arelenglish/harbor_master/backend/internal/permits"
	"github.com/arelenglish/harbor_master/backend/internal/platform"
	"github.com/arelenglish/harbor_master/backend/internal/profile"
	"github.com/arelenglish/harbor_master/backend/internal/sales"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/storage"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/tracker"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
)

type mapEnv struct {
	compliance *compliance.Service // the compliance section (#266): tests run its daily jobs
	addr       string
	adminEmail string
	adminPass  string
	ownerID    uuid.UUID
	tenantID   uuid.UUID
	superPool  *pgxpool.Pool
	store      *db.Store
	mail       *captureMailer
	fakeStripe *finance.FakeProvider // the finance e2e flips its account flags
	finance    *finance.Service      // the finance e2e runs the bank-failure sweep
	messaging  *messaging.Service    // the messages e2e sends deliveries itself
	sales      *sales.Service        // the shop e2e runs the abandoned-purchase sweep
	srv        *api.Server
	certReader *insurance.FakeReader
	extraction *insurance.Service
	vessels    *vessels.Service // the conversation emails run after the commit (WaitChatEmails)
	blob       storage.Store    // the tracker e2e checks that a removed file leaves the bucket
	tracker    *tracker.Service // the tracker e2e wires a fake GitHub client (#353)
}

func setupMapAPI(t *testing.T) *mapEnv {
	t.Helper()
	t.Parallel()
	return setupMapAPISerial(t)
}

// setupMapAPISerial is setupMapAPI for a test that changes state of the whole process, such
// as the output of the log package. The test runs alone, not with the parallel tests.
func setupMapAPISerial(t *testing.T) *mapEnv {
	t.Helper()
	ctx := context.Background()
	superDSN := testutil.MigratedPostgis(t)
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(superPool.Close)

	var tid, ownerID uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('ptown','Provincetown') RETURNING id`).Scan(&tid); err != nil {
		t.Fatal(err)
	}
	// Built-in Mooring permit type for this post-migration test tenant (mirrors platform.Create;
	// mooring applications reference it via the now-NOT-NULL permit_type_id).
	if _, err := superPool.Exec(ctx, `WITH g AS (
		  INSERT INTO gl_codes (tenant_id, code) VALUES ($1,'4000-MOORING')
		  ON CONFLICT (tenant_id, code) DO UPDATE SET code = EXCLUDED.code RETURNING id
		)
		INSERT INTO permit_types (tenant_id, name, slug, description, price_cents, gl_code_id, active, billing_period, spatial_mode, requires_vessel)
		SELECT $1, 'Mooring permit', 'mooring-permit', '', 0, g.id, true, 'seasonal', 'mooring', true FROM g`, tid); err != nil {
		t.Fatal(err)
	}
	hash, err := auth.Hash("adminpassword12")
	if err != nil {
		t.Fatal(err)
	}
	// Unified identity: the credential lives on the global identity; the admin user is a
	// membership linked to it (login authenticates the identity).
	var adminIdentity uuid.UUID
	if err := superPool.QueryRow(ctx,
		`INSERT INTO identities (email,password_hash,email_verified_at,display_name,is_platform_admin,status)
		 VALUES ('boss@ptown.test',$1,now(),'Boss Admin',false,'active') RETURNING id`, hash).Scan(&adminIdentity); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx,
		`INSERT INTO users (tenant_id,identity_id,email,role,status)
		 VALUES ($1,$2,'boss@ptown.test','admin','active') RETURNING id`, tid, adminIdentity).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(appPool.Close)
	sqlDB, err := sql.Open("pgx", testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	store := db.NewStore(appPool)
	sessions := auth.NewSessionManager(sqlDB, false)
	authsvc := auth.NewService(store, auth.LogMailer{}, func(base, path, raw string) string { return base + path }, func(slug string) string { return "http://harbor.app/" + slug })
	resolver := tenancy.NewPathResolver(api.NewLookup(store), 0)
	vesselsvc := vessels.NewService(store)
	profilesvc := profile.NewService(store)
	mail := &captureMailer{wait: vesselsvc.WaitChatEmails}

	// Async ingest: a shared filesystem-staged ingest service + a real background worker, so the
	// sonar e2e drives the true async path (upload → enqueue → worker windows it → poll job).
	blob, err := storage.New(config.Config{StagingDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	vesselsvc.SetBlob(blob)
	ingestsvc := ingest.NewService(store, blob)
	fakeStripe := finance.NewFakeProvider()
	appsvc := applications.NewService(store, mail, func(slug string) string { return "http://harbor.app/" + slug }, billing.NewService(store))
	financesvc := finance.NewService(store, fakeStripe)
	financesvc.SetRefundNotifier(appsvc.SendRefundEmail)
	financesvc.SetPurchaseNotifier(appsvc.SendPurchaseEmailForPayment)
	appsvc.SetClaimLinker(authsvc.ClaimLink)
	financesvc.SetBankFailureNotifier(appsvc.SendBankPaymentFailedEmails)
	vesselsvc.SetChatNotifier(appsvc)
	srv := api.NewServer(store, authsvc, sessions, spatial.NewService(store), appsvc, platform.NewService(store, permits.NewService(store), vesselsvc, profilesvc), permits.NewService(store), billing.NewService(store), vesselsvc, profilesvc, ingestsvc, documents.NewService(store, blob), financesvc, "test-webhook-secret", "stripe-test-secret")
	srv.SetStripePublishableKey("pk_test_platform")
	// No messaging worker in tests: a test sends deliveries itself with DeliverPending.
	messagingsvc := messaging.NewService(store, mail, func(slug string) string { return "http://harbor.app/" + slug })
	srv.SetMessaging(messagingsvc)
	srv.SetPeoplePhotos(people.NewPhotoService(store, blob))
	certReader := &insurance.FakeReader{Answer: insurance.RawAnswer{IsProofOfInsurance: true}}
	extraction := insurance.NewService(store, documents.NewService(store, blob), certReader, "claude-test")
	srv.SetInsuranceExtraction(extraction)
	compliancesvc := compliance.NewService(store, blob, mail, "https://harbor.app")
	srv.SetCompliance(compliancesvc)
	trackersvc := tracker.NewService(store)
	trackersvc.SetMail(mail, "https://harbor.app")
	trackersvc.SetBlob(blob)
	srv.SetTracker(trackersvc)
	worker := ingest.NewWorker(store, blob)
	worker.OnComplete(srv.ClearSonarTileCache)
	ingestsvc.SetNotifier(worker.Notify)
	wctx, wcancel := context.WithCancel(context.Background())
	t.Cleanup(wcancel)
	go worker.Run(wctx)
	handler := api.NewRouter(srv, resolver, sessions, store, nil, "", "")

	// This tenant is inserted directly via SQL (not platform.Create), so seed its built-in
	// vessel types explicitly — mirrors the Mooring permit type seed above.
	if err := vesselsvc.SeedDefaults(ctx, tid); err != nil {
		t.Fatal(err)
	}
	// Likewise seed the built-in applicant profile-field schema.
	if err := profilesvc.SeedDefaults(ctx, tid); err != nil {
		t.Fatal(err)
	}

	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	// Registered last, so it runs first: no email goroutine outlives the server or the pools.
	t.Cleanup(vesselsvc.WaitChatEmails)
	return &mapEnv{compliance: compliancesvc, srv: srv, certReader: certReader, extraction: extraction, vessels: vesselsvc, sales: sales.NewService(store), addr: ts.Listener.Addr().String(), adminEmail: "boss@ptown.test", adminPass: "adminpassword12", ownerID: ownerID, tenantID: tid, superPool: superPool, store: store, mail: mail, fakeStripe: fakeStripe, finance: financesvc, messaging: messagingsvc, blob: blob, tracker: trackersvc}
}

// anon returns a fresh CSRF-primed (but unauthenticated) client for anonymous apply flows.
func (e *mapEnv) anon(t *testing.T, host string) *client {
	c := e.client(t, host)
	c.ensureCSRF()
	return c
}

// publicMapHasMooring reports whether the public /map FeatureCollection includes the mooring id
// (the public read hides expired/removed/derelict moorings).
func (e *mapEnv) publicMapHasMooring(t *testing.T, host, mooringID string) bool {
	t.Helper()
	c := e.client(t, host)
	var m struct {
		Moorings struct {
			Features []struct {
				Properties map[string]any `json:"properties"`
			} `json:"features"`
		} `json:"moorings"`
	}
	decode(t, c.get("/api/v1/map"), &m)
	for _, f := range m.Moorings.Features {
		if id, _ := f.Properties["id"].(string); id == mooringID {
			return true
		}
	}
	return false
}

// client routes all requests to the test server. `town` is a municipality's slug ("" for the
// platform root); every request goes to ONE host, http://harbor.app/<town>, as in production.
// Each client has its own cookie jar, so two clients are two browsers.
func (e *mapEnv) client(t *testing.T, town string) *client {
	jar, _ := cookiejar.New(nil)
	addr := e.addr
	hc := &http.Client{
		Jar: jar,
		Transport: &http.Transport{DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "tcp", addr)
		}},
	}
	base := "http://harbor.app"
	if town != "" {
		base += "/" + town
	}
	return &client{t: t, base: base, http: hc}
}

func decode(t *testing.T, r *http.Response, v any) {
	t.Helper()
	defer r.Body.Close()
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		t.Fatalf("decode: %v", err)
	}
}

func TestHarborMapE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	const apex = ""

	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}
	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}

	// --- admin defines geometry ---
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := putJSON(admin, "/api/v1/admin/harbor/settings", obj("defaultReservedRadiusM", 15, "ownershipVisibility", "occupancy_only", "defaultZoom", 14, "centerLng", -70.18, "centerLat", 42.05)); r.StatusCode != 204 {
		t.Fatalf("put settings: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main Harbor", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	// A mooring field is now the placement gate: enclose the "valid" coords (-70.178,42.046
	// and the mooring at -70.180,42.050) inside it.
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/moorings", obj("geom", point(-70.180, 42.050), "status", "assigned", "ownerUserId", e.ownerID.String(), "label", "A1")); r.StatusCode != 200 {
		t.Fatalf("create mooring: %d", r.StatusCode)
	}

	// --- admin GET /map sees owner identity ---
	var adminMap struct {
		Moorings struct {
			Features []struct {
				Properties map[string]any `json:"properties"`
			} `json:"features"`
		} `json:"moorings"`
		Harbors struct {
			Features []any `json:"features"`
		} `json:"harbors"`
	}
	decode(t, admin.get("/api/v1/map"), &adminMap)
	if len(adminMap.Harbors.Features) != 1 || len(adminMap.Moorings.Features) != 1 {
		t.Fatalf("admin map: harbors=%d moorings=%d", len(adminMap.Harbors.Features), len(adminMap.Moorings.Features))
	}
	if adminMap.Moorings.Features[0].Properties["ownerName"] != "Boss Admin" {
		t.Fatalf("admin should see ownerName, got %v", adminMap.Moorings.Features[0].Properties)
	}

	// --- anonymous GET /map: occupancy but no identity ---
	anon := e.client(t, ptown)
	var pubMap struct {
		Moorings struct {
			Features []struct {
				Properties map[string]any `json:"properties"`
			} `json:"features"`
		} `json:"moorings"`
	}
	decode(t, anon.get("/api/v1/map"), &pubMap)
	pp := pubMap.Moorings.Features[0].Properties
	if _, has := pp["ownerName"]; has {
		t.Fatalf("anon must not see ownerName, got %v", pp)
	}
	if pp["occupied"] != true {
		t.Fatalf("anon should see occupied, got %v", pp)
	}

	// --- validate preview ---
	var vIn, vOut struct {
		Valid   bool     `json:"valid"`
		Reasons []string `json:"reasons"`
	}
	anon.ensureCSRF()
	decode(t, anon.post("/api/v1/moorings/validate", obj("point", point(-70.178, 42.046))), &vIn)
	if !vIn.Valid {
		t.Fatalf("expected valid point, got %+v", vIn)
	}
	decode(t, anon.post("/api/v1/moorings/validate", obj("point", point(-70.300, 42.050))), &vOut)
	if vOut.Valid || !contains(vOut.Reasons, "outside_mooring_field") {
		t.Fatalf("expected outside_mooring_field, got %+v", vOut)
	}
	// open water INSIDE the harbor boundary but OUTSIDE every mooring field -> still invalid
	// (the field, not the harbor, is the placement gate).
	var vOpenWater struct {
		Valid   bool     `json:"valid"`
		Reasons []string `json:"reasons"`
	}
	decode(t, anon.post("/api/v1/moorings/validate", obj("point", point(-70.188, 42.050))), &vOpenWater)
	if vOpenWater.Valid || !contains(vOpenWater.Reasons, "outside_mooring_field") {
		t.Fatalf("expected outside_mooring_field for in-harbor open water, got %+v", vOpenWater)
	}

	// --- apex /map -> 404 (platform context) ---
	if r := e.client(t, apex).get("/api/v1/map"); r.StatusCode != 404 {
		t.Fatalf("apex /map should 404, got %d", r.StatusCode)
	}
}

// TestValidateMooringWithVesselE2E drives the /moorings/validate endpoint with a chosen
// vessel: the server resolves the holder-scoped vessel's LOA, sizes the swing circle, and
// returns radiusM. A request with no vesselId omits radiusM.
func TestValidateMooringWithVesselE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"

	point := func(lng, lat float64) map[string]any {
		return map[string]any{"type": "Point", "coordinates": []float64{lng, lat}}
	}
	poly := map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.19, 42.04}, {-70.17, 42.04}, {-70.17, 42.06}, {-70.19, 42.06}, {-70.19, 42.04}}}}

	// Admin defines a harbor + a mooring field gate enclosing the valid coord.
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/harbors", obj("name", "Main Harbor", "geom", poly)); r.StatusCode != 200 {
		t.Fatalf("create harbor: %d", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/mooring-fields", obj("name", "Field A", "geom", fieldPoly)); r.StatusCode != 200 {
		t.Fatalf("create mooring field: %d", r.StatusCode)
	}

	// A logged-in tenant user owning a 40-ft vessel.
	user := e.client(t, ptown)
	user.ensureCSRF()
	if r := user.post("/api/v1/auth/register", obj("email", "skipper@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	var types []struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
	decode(t, user.get("/api/v1/vessel-types"), &types)
	var powerboatID string
	for _, vt := range types {
		if vt.Slug == "powerboat" {
			powerboatID = vt.Id
		}
	}
	if powerboatID == "" {
		t.Fatalf("powerboat type not found in %+v", types)
	}
	var v struct {
		Id string `json:"id"`
	}
	cr := user.post("/api/v1/vessels", obj(
		"vesselTypeId", powerboatID, "name", "Big Rig", "lengthFt", 40, "commercial", false,
		"fieldValues", obj("registration_number", "MA9999ZZ"),
	))
	if cr.StatusCode != 200 {
		t.Fatalf("create vessel expected 200, got %d", cr.StatusCode)
	}
	decode(t, cr, &v)
	if v.Id == "" {
		t.Fatalf("vessel id empty")
	}

	// --- validate WITH vesselId -> radiusM set (~ SwingRadiusM(40, 5)) ---
	var withVessel struct {
		Valid   bool     `json:"valid"`
		Reasons []string `json:"reasons"`
		RadiusM *float64 `json:"radiusM"`
	}
	decode(t, user.post("/api/v1/moorings/validate", obj("point", point(-70.178, 42.046), "vesselId", v.Id)), &withVessel)
	if !withVessel.Valid {
		t.Fatalf("expected valid placement, got %+v", withVessel)
	}
	if withVessel.RadiusM == nil {
		t.Fatalf("expected radiusM to be set when vesselId supplied, got nil")
	}
	want := spatial.SwingRadiusM(40, spatial.DefaultSwingAllowanceM)
	if d := *withVessel.RadiusM - want; d > 0.01 || d < -0.01 {
		t.Fatalf("radiusM: want ~%v, got %v", want, *withVessel.RadiusM)
	}

	// --- validate WITHOUT vesselId -> radiusM absent ---
	var noVessel struct {
		Valid   bool     `json:"valid"`
		Reasons []string `json:"reasons"`
		RadiusM *float64 `json:"radiusM"`
	}
	decode(t, user.post("/api/v1/moorings/validate", obj("point", point(-70.178, 42.046))), &noVessel)
	if !noVessel.Valid {
		t.Fatalf("expected valid placement, got %+v", noVessel)
	}
	if noVessel.RadiusM != nil {
		t.Fatalf("expected radiusM absent without vesselId, got %v", *noVessel.RadiusM)
	}
}

// fieldPoly is the mooring-field gate used across the spatial e2e tests: a sub-rectangle
// inside the standard harbor poly that encloses the canonical "valid" coords
// (-70.178,42.046, the seeded mooring at -70.180,42.050, and the claim-existing target at
// -70.182,42.050) but EXCLUDES open-water coords used for the invalid-placement cases
// (e.g. -70.30,42.05 and -70.18,42.060).
var fieldPoly = map[string]any{"type": "Polygon", "coordinates": [][][]float64{{{-70.186, 42.044}, {-70.174, 42.044}, {-70.174, 42.056}, {-70.186, 42.056}, {-70.186, 42.044}}}}

// reqProfile is a complete applicant profile (full_name + mailing_address) satisfying the
// default seeded REQUIRED profile fields, so an apply passes the Phase-2 tenant-wide required-
// profile gate. Apply tests attach it via obj("profile", reqProfile()). A fresh map per call
// (callers may mutate / the value is shared otherwise).
func reqProfile() map[string]any {
	return obj(
		"full_name", "Test Applicant",
		"mailing_address", obj("street", "1 Main St", "city", "Provincetown", "state", "MA", "zip", "02657"),
	)
}

// completeProfile fills a logged-in client's applicant profile with the required defaults so
// their applies pass the Phase-2 tenant-wide required-profile gate (the analog of attaching
// reqProfile() to an anonymous apply). Used by tests where a registered user applies.
func completeProfile(t *testing.T, c *client) {
	t.Helper()
	if r := c.put("/api/v1/me/profile", obj("values", reqProfile())); r.StatusCode != 200 {
		t.Fatalf("complete profile: %d", r.StatusCode)
	}
}

func contains(xs []string, s string) bool {
	return slices.Contains(xs, s)
}

// putJSON issues a PUT with CSRF (the client helper only has GET/POST).
func putJSON(c *client, path string, body any) *http.Response {
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest(http.MethodPut, c.base+path, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("PUT %s: %v", path, err)
	}
	return resp
}
