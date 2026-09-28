package webui_test

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/webui"
)

func TestServesIndexAndFallback(t *testing.T) {
	h := webui.Handler("")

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

	// A missing /fonts/ glyph range MUST be a real 404, never the SPA HTML — otherwise
	// MapLibre would try to parse index.html as a glyph PBF. (The real PBFs are embedded
	// only in the production build's dist, so any /fonts/ path 404s in this test.)
	rr3 := httptest.NewRecorder()
	h.ServeHTTP(rr3, httptest.NewRequest("GET", "/fonts/Noto%20Sans%20Regular/0-255.pbf", nil))
	if rr3.Code != 404 {
		t.Fatalf("missing font range: want 404, got %d", rr3.Code)
	}
	if strings.Contains(rr3.Body.String(), `id="root"`) {
		t.Fatal("missing font range returned the SPA index.html instead of 404")
	}
}
