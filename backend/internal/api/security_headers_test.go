package api

import (
	"net/http/httptest"
	"testing"

	"github.com/alexedwards/scs/v2"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func TestSecurityHeadersOnAuthAndPublicResponses(t *testing.T) {
	// Use the real router without a database. These requests never require a stored identity.
	sessions := scs.New()
	s := &Server{sessions: sessions}
	h := NewRouter(s, tenancy.NewHostResolver(nil, "harbor.example"), sessions, nil, nil, "", "harbor.example", []string{"www.harbor.example"})
	for _, tt := range []struct {
		name, method, target, host string
		status                     int
		noStore                    bool
	}{
		{"csrf token", "GET", "/api/v1/auth/csrf", "harbor.example", 200, true},
		{"anonymous identity", "GET", "/api/v1/auth/me", "harbor.example", 401, true},
		{"csrf refusal", "POST", "/api/v1/auth/login", "harbor.example", 403, true},
		{"password page", "GET", "/set-password?token=secret", "harbor.example", 200, true},
		{"verification page", "GET", "/verify-email?token=secret", "harbor.example", 200, true},
		{"canonical token redirect", "GET", "/set-password?token=secret", "www.harbor.example", 301, true},
		{"handoff refusal", "GET", "/api/v1/auth/accept?token=secret", "harbor.example", 302, true},
		{"public image", "GET", "/og-image.png", "harbor.example", 200, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(tt.method, tt.target, nil)
			r.Host = tt.host
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != tt.status {
				t.Fatalf("status = %d, want %d", w.Code, tt.status)
			}
			if got := w.Header().Get("Referrer-Policy"); got != "no-referrer" {
				t.Fatalf("referrer policy = %q", got)
			}
			if got := w.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Fatalf("content type options = %q", got)
			}
			if got := w.Header().Get("Cache-Control"); tt.noStore && got != "no-store" {
				t.Fatalf("cache control = %q", got)
			} else if !tt.noStore && got != "public, max-age=3600" {
				t.Fatalf("public image cache control = %q", got)
			}
		})
	}
}
