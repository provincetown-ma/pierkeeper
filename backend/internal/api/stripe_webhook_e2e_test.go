package api_test

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/applications"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/finance"
	"github.com/arelenglish/harbor_master/backend/internal/permits"
	"github.com/arelenglish/harbor_master/backend/internal/platform"
	"github.com/arelenglish/harbor_master/backend/internal/profile"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
)

// stripeSign produces a valid Stripe-Signature header for a payload: Stripe's
// documented scheme is v1 = HMAC-SHA256(secret, "<timestamp>.<payload>").
func stripeSign(secret string, payload []byte) string {
	ts := time.Now().Unix()
	mac := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(mac, "%d.%s", ts, payload)
	return fmt.Sprintf("t=%d,v1=%s", ts, hex.EncodeToString(mac.Sum(nil)))
}

// TestStripeWebhookE2E proves the signature gate (503 unconfigured / 401 bad sig),
// the account.updated ingest (flags land on tenant_stripe_accounts), idempotent
// replay, and the ack-and-ignore arms (unknown account, unrelated event type).
func TestStripeWebhookE2E(t *testing.T) {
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
	var tid string
	if err := superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('hooktown','Hooktown') RETURNING id`).Scan(&tid); err != nil {
		t.Fatalf("seed tenant: %v", err)
	}
	if _, err := superPool.Exec(ctx,
		`INSERT INTO tenant_stripe_accounts (tenant_id, stripe_account_id) VALUES ($1,'acct_hook1')`, tid); err != nil {
		t.Fatalf("seed stripe account: %v", err)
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
	const secret = "whsec_e2e_test"
	newHandler := func(webhookSecret string) http.Handler {
		srv := api.NewServer(store, authsvc, sessions, spatial.NewService(store),
			applications.NewService(store, auth.LogMailer{}, func(host string) string { return "http://" + host + "/reset" }, billing.NewService(store)),
			platform.NewService(store, permits.NewService(store), vessels.NewService(store), profile.NewService(store)),
			permits.NewService(store), billing.NewService(store), vessels.NewService(store), profile.NewService(store),
			testIngestService(t, store), testDocumentsService(t, store),
			finance.NewService(store, finance.NewFakeProvider()), "postmark-secret", webhookSecret)
		return api.NewRouter(srv, resolver, sessions, store, nil)
	}
	h := newHandler(secret)

	deliver := func(handler http.Handler, payload []byte, sig string) int {
		req := httptest.NewRequest("POST", "http://harbor.app/api/v1/webhooks/stripe", bytes.NewReader(payload))
		req.Host = "harbor.app"
		if sig != "" {
			req.Header.Set("Stripe-Signature", sig)
		}
		rr := httptest.NewRecorder()
		handler.ServeHTTP(rr, req)
		return rr.Code
	}

	accountUpdated := func(acct string, charges, details bool) []byte {
		return fmt.Appendf(nil,
			`{"id":"evt_1","type":"account.updated","account":%q,"data":{"object":{"id":%q,"charges_enabled":%t,"details_submitted":%t}}}`,
			acct, acct, charges, details)
	}

	// Unconfigured secret ⇒ 503, even with a "valid" signature.
	p := accountUpdated("acct_hook1", true, true)
	if c := deliver(newHandler(""), p, stripeSign(secret, p)); c != http.StatusServiceUnavailable {
		t.Fatalf("unconfigured expected 503, got %d", c)
	}

	// Bad signature ⇒ 401; nothing recorded.
	if c := deliver(h, p, stripeSign("whsec_wrong", p)); c != http.StatusUnauthorized {
		t.Fatalf("bad signature expected 401, got %d", c)
	}
	if c := deliver(h, p, ""); c != http.StatusUnauthorized {
		t.Fatalf("missing signature expected 401, got %d", c)
	}
	var charges, details bool
	if err := superPool.QueryRow(ctx,
		`SELECT charges_enabled, details_submitted FROM tenant_stripe_accounts WHERE stripe_account_id='acct_hook1'`).
		Scan(&charges, &details); err != nil {
		t.Fatalf("read flags: %v", err)
	}
	if charges || details {
		t.Fatal("rejected deliveries must not update the account flags")
	}

	// Valid account.updated ⇒ 200 + flags recorded.
	if c := deliver(h, p, stripeSign(secret, p)); c != http.StatusOK {
		t.Fatalf("valid delivery expected 200, got %d", c)
	}
	if err := superPool.QueryRow(ctx,
		`SELECT charges_enabled, details_submitted FROM tenant_stripe_accounts WHERE stripe_account_id='acct_hook1'`).
		Scan(&charges, &details); err != nil {
		t.Fatalf("read flags: %v", err)
	}
	if !charges || !details {
		t.Fatalf("account.updated not ingested: charges=%t details=%t", charges, details)
	}

	// Idempotent replay ⇒ still 200, flags unchanged.
	if c := deliver(h, p, stripeSign(secret, p)); c != http.StatusOK {
		t.Fatalf("replay expected 200, got %d", c)
	}

	// Unknown account id ⇒ 200 ack, no-op. Unrelated event type ⇒ 200 ack.
	unknown := accountUpdated("acct_nobody", true, true)
	if c := deliver(h, unknown, stripeSign(secret, unknown)); c != http.StatusOK {
		t.Fatalf("unknown account expected 200 ack, got %d", c)
	}
	other := []byte(`{"id":"evt_2","type":"payout.paid","account":"acct_hook1","data":{"object":{}}}`)
	if c := deliver(h, other, stripeSign(secret, other)); c != http.StatusOK {
		t.Fatalf("unrelated event expected 200 ack, got %d", c)
	}
}
