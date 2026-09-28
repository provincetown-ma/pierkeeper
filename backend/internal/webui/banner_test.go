package webui

import (
	"strings"
	"testing"
)

// The environment banner is a VALUE, not a branch on the environment's name: production
// leaves it empty. It is injected by the server so it paints before the React bundle loads —
// a reviewer must never see a staging page without it, least of all while it is still
// loading.
func TestInjectBanner(t *testing.T) {
	page := []byte(`<body><div id="root"></div></body>`)

	t.Run("empty banner injects nothing (production)", func(t *testing.T) {
		for _, empty := range []string{"", "   "} {
			if got := string(injectBanner(page, empty)); got != string(page) {
				t.Fatalf("banner %q changed the page: %s", empty, got)
			}
		}
	})

	t.Run("a banner renders above the app", func(t *testing.T) {
		out := string(injectBanner(page, "staging"))
		if !strings.Contains(out, ">STAGING<") {
			t.Fatalf("banner text missing or not upper-cased: %s", out)
		}
		// Before #root, so it is on screen from the first paint.
		if strings.Index(out, "STAGING") > strings.Index(out, `id="root"`) {
			t.Fatalf("banner must precede the app root: %s", out)
		}
		// Fixed + pointer-events:none: it shifts no layout and swallows no clicks, so the
		// full-bleed harbour map and every overlay control keep working underneath it.
		for _, want := range []string{"position:fixed", "pointer-events:none", "#dc2626"} {
			if !strings.Contains(out, want) {
				t.Errorf("banner style missing %q: %s", want, out)
			}
		}
	})

	t.Run("banner text is escaped", func(t *testing.T) {
		out := string(injectBanner(page, `<script>alert(1)</script>`))
		if strings.Contains(out, "<script>") {
			t.Fatalf("banner text must be escaped: %s", out)
		}
	})
}
