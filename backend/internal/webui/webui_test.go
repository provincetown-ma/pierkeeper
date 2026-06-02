package webui_test

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/webui"
)

func TestServesIndexAndFallback(t *testing.T) {
	h := webui.Handler()

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/", nil))
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), `id="root"`) {
		t.Fatalf("root: %d %q", rr.Code, rr.Body.String())
	}

	// Unknown client route → SPA fallback (index.html), not 404.
	rr2 := httptest.NewRecorder()
	h.ServeHTTP(rr2, httptest.NewRequest("GET", "/admin/harbor", nil))
	if rr2.Code != 200 || !strings.Contains(rr2.Body.String(), `id="root"`) {
		t.Fatalf("fallback: %d", rr2.Code)
	}
}
