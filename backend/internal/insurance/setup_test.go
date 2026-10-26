package insurance

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

// The headers of the last model list.
var lastAPIKey, lastAuth atomic.Value

// fakeClaude answers a token exchange and a model list. reject makes both fail.
func fakeClaude(t *testing.T, reject bool) (*httptest.Server, *atomic.Int32, *atomic.Int32) {
	return fakeClaudeRefusing(t, reject, 0)
}

// fakeClaudeRefusing refuses the first refuseFirst exchanges, as Anthropic does for a key id
// it has not downloaded yet, then accepts.
func fakeClaudeRefusing(t *testing.T, reject bool, refuseFirst int32) (*httptest.Server, *atomic.Int32, *atomic.Int32) {
	t.Helper()
	var exchanges, lists atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/oauth/token", func(w http.ResponseWriter, r *http.Request) {
		if exchanges.Add(1) <= refuseFirst {
			http.Error(w, `{"error":{"type":"authentication_error","message":"Authentication failed"}}`, http.StatusUnauthorized)
			return
		}
		if reject {
			http.Error(w, `{"error":{"type":"authentication_error","message":"Authentication failed"}}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "sk-ant-oat01-x", "token_type": "Bearer", "expires_in": 3600})
	})
	mux.HandleFunc("GET /v1/models", func(w http.ResponseWriter, r *http.Request) {
		lists.Add(1)
		lastAPIKey.Store(r.Header.Get("X-Api-Key"))
		lastAuth.Store(r.Header.Get("Authorization"))
		if reject {
			http.Error(w, `{"type":"error","error":{"type":"authentication_error","message":"no"}}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": []any{}, "has_more": false})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, &exchanges, &lists
}

var testFed = Federation{RuleID: "fdrl_x", OrganizationID: "00000000-0000-0000-0000-000000000000", ServiceAccountID: "svac_x", WorkspaceID: "wrkspc_x"}

func staticToken(context.Context) (string, error) { return "header.payload.signature", nil }

func TestChooseReaderPrefersFederation(t *testing.T) {
	srv, exchanges, lists := fakeClaude(t, false)
	t.Setenv("ANTHROPIC_API_KEY", "should-not-be-used")
	r, cred := ChooseReader("claude-opus-5-5", testFed, staticToken, true, srv.URL)
	if r == nil || cred != CredentialFederation {
		t.Fatalf("credential %q, want federation", cred)
	}
	if err := WarmAfter(context.Background(), r, 0, cred); err != nil {
		t.Fatalf("warm: %v", err)
	}
	if exchanges.Load() != 1 || lists.Load() != 1 {
		t.Fatalf("exchanges %d, lists %d; the federated reader must exchange, not use the key", exchanges.Load(), lists.Load())
	}
	if lastAPIKey.Load() != "" || lastAuth.Load() != "Bearer sk-ant-oat01-x" {
		t.Fatalf("headers X-Api-Key %q, Authorization %q: federation must send only its access token", lastAPIKey.Load(), lastAuth.Load())
	}
}

func TestChooseReaderFallsBackToTheAPIKey(t *testing.T) {
	srv, exchanges, lists := fakeClaude(t, false)
	t.Setenv("ANTHROPIC_API_KEY", "sk-ant-test")
	// Incomplete federation (no service account), or no running issuer: the key is used.
	for _, tc := range []struct {
		fed   Federation
		token func(context.Context) (string, error)
	}{
		{Federation{RuleID: "fdrl_x", OrganizationID: "o"}, staticToken},
		{testFed, nil},
	} {
		r, cred := ChooseReader("claude-opus-5-5", tc.fed, tc.token, true, srv.URL)
		if r == nil || cred != CredentialAPIKey {
			t.Fatalf("credential %q, want api_key", cred)
		}
		if err := WarmAfter(context.Background(), r, 0, cred); err != nil {
			t.Fatalf("warm: %v", err)
		}
	}
	if exchanges.Load() != 0 || lists.Load() != 2 {
		t.Fatalf("exchanges %d, lists %d; the key path must not exchange", exchanges.Load(), lists.Load())
	}
	if lastAPIKey.Load() != "sk-ant-test" {
		t.Fatalf("the key path must send the key, sent %q", lastAPIKey.Load())
	}
}

func TestChooseReaderNone(t *testing.T) {
	if r, cred := ChooseReader("m", Federation{}, nil, false, ""); r != nil || cred != CredentialNone {
		t.Fatalf("no credential: %v %q", r, cred)
	}
}

func shortRetries(t *testing.T) {
	t.Helper()
	attempts, retry := warmAttempts, warmRetry
	warmAttempts, warmRetry = 3, time.Millisecond
	t.Cleanup(func() { warmAttempts, warmRetry = attempts, retry })
}

// The first exchange with a new key fails (Anthropic has not downloaded it yet); the warm-up
// tries again and works.
func TestWarmAfterRetriesARefusedExchange(t *testing.T) {
	shortRetries(t)
	srv, exchanges, lists := fakeClaudeRefusing(t, false, 1)
	r, cred := ChooseReader("m", testFed, staticToken, false, srv.URL)
	if err := WarmAfter(context.Background(), r, 0, cred); err != nil {
		t.Fatalf("warm: %v", err)
	}
	if exchanges.Load() != 2 || lists.Load() != 1 {
		t.Fatalf("exchanges %d, lists %d; want 2 and 1", exchanges.Load(), lists.Load())
	}
}

// After a rotation the hook builds a fresh reader, so it exchanges again even though an older
// reader holds a cached token.
func TestRewarmOnNewKeyExchangesAgain(t *testing.T) {
	shortRetries(t)
	srv, exchanges, _ := fakeClaude(t, false)
	r, cred := ChooseReader("m", testFed, staticToken, false, srv.URL)
	if err := WarmAfter(context.Background(), r, 0, cred); err != nil {
		t.Fatal(err)
	}
	RewarmOnNewKey(context.Background(), "m", testFed, staticToken, 0, srv.URL)()
	deadline := time.Now().Add(5 * time.Second)
	for exchanges.Load() < 2 {
		if time.Now().After(deadline) {
			t.Fatalf("exchanges %d; the hook must exchange with a fresh reader", exchanges.Load())
		}
		time.Sleep(5 * time.Millisecond)
	}
	// Without federation the hook does nothing.
	RewarmOnNewKey(context.Background(), "m", Federation{}, nil, 0, srv.URL)()
}

func TestWarmAfterReportsAFailureAndStopsOnCancel(t *testing.T) {
	shortRetries(t)
	srv, _, _ := fakeClaude(t, true)
	r, cred := ChooseReader("m", testFed, staticToken, false, srv.URL)
	if err := WarmAfter(context.Background(), r, 0, cred); err == nil {
		t.Fatal("a refused exchange must be reported")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := WarmAfter(ctx, r, time.Hour, cred); err == nil {
		t.Fatal("a canceled wait must return")
	}
}
