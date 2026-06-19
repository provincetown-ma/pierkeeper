package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TestPostmarkWebhookE2E drives the open/click webhook over HTTP: it's secret-guarded (401 without
// the right basic-auth password), resolves the provider MessageID to its tenant via the SECURITY
// DEFINER function (no tenant host), records the event + bumps the rollup, and 200-acks an unknown
// id without effect.
func TestPostmarkWebhookE2E(t *testing.T) {
	e := setupAPI(t)
	ctx := context.Background()

	pool, err := pgxpool.New(ctx, e.superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	// Seed a sent-email record (superuser bypasses RLS) with a known provider MessageID.
	pid := "pm-" + uuid.NewString()
	var emailID uuid.UUID
	if err := pool.QueryRow(ctx,
		`INSERT INTO email_messages (tenant_id, provider_message_id, kind, subject, recipient_email)
		 VALUES ($1,$2,'hm_message','Hi','bo@x.test') RETURNING id`, e.tenantA, pid).Scan(&emailID); err != nil {
		t.Fatalf("seed email_messages: %v", err)
	}

	c := e.client(t, "provincetown.localhost")
	post := func(secret string, payload any) *http.Response {
		var buf bytes.Buffer
		_ = json.NewEncoder(&buf).Encode(payload)
		req, _ := http.NewRequest(http.MethodPost, c.base+"/api/v1/webhooks/postmark", &buf)
		req.Header.Set("Content-Type", "application/json")
		if secret != "" {
			req.SetBasicAuth("postmark", secret)
		}
		resp, err := c.http.Do(req)
		if err != nil {
			t.Fatalf("webhook POST: %v", err)
		}
		return resp
	}

	openEvt := obj("RecordType", "Open", "MessageID", pid, "RecordedAt", "2026-06-18T14:00:00Z")

	if r := post("", openEvt); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("no auth: want 401, got %d", r.StatusCode)
	}
	if r := post("wrong-secret", openEvt); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong secret: want 401, got %d", r.StatusCode)
	}
	if r := post("test-webhook-secret", openEvt); r.StatusCode != http.StatusOK {
		t.Fatalf("valid open: want 200, got %d", r.StatusCode)
	}
	// A click for the same message.
	if r := post("test-webhook-secret", obj("RecordType", "Click", "MessageID", pid,
		"RecordedAt", "2026-06-18T14:01:00Z", "OriginalLink", "https://provincetown.localhost/applications")); r.StatusCode != http.StatusOK {
		t.Fatalf("valid click: want 200, got %d", r.StatusCode)
	}
	// Unknown MessageID → 200 ack, no effect.
	if r := post("test-webhook-secret", obj("RecordType", "Open", "MessageID", "unknown-id",
		"RecordedAt", "2026-06-18T14:00:00Z")); r.StatusCode != http.StatusOK {
		t.Fatalf("unknown id: want 200, got %d", r.StatusCode)
	}

	var openCount, clickCount, evCount int
	if err := pool.QueryRow(ctx, `SELECT open_count, click_count FROM email_messages WHERE id=$1`, emailID).
		Scan(&openCount, &clickCount); err != nil {
		t.Fatalf("read rollup: %v", err)
	}
	if openCount != 1 || clickCount != 1 {
		t.Errorf("rollup open=%d click=%d, want 1/1", openCount, clickCount)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM email_events WHERE email_message_id=$1`, emailID).Scan(&evCount); err != nil {
		t.Fatalf("read events: %v", err)
	}
	if evCount != 2 {
		t.Errorf("events = %d, want 2 (open+click)", evCount)
	}
}
