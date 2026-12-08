package tenancy

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestIsReserved(t *testing.T) {
	for _, s := range []string{"api", "login", "admin", "console", "assets", "og-image.png", "tiles", "www", "explore"} {
		if !IsReserved(s) {
			t.Fatalf("%q must be reserved", s)
		}
	}
	for _, s := range []string{"provincetown", "wellfleet", "gloucester", ""} {
		if IsReserved(s) {
			t.Fatalf("%q must not be reserved", s)
		}
	}
}

// Every first segment of a web route is reserved, so a municipality's slug can never shadow a
// page. The test reads web/src/App.tsx as text, like web/src/map/oneMap.test.ts reads sources.
func TestEveryWebRouteFirstSegmentIsReserved(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "..", "..", "web", "src", "App.tsx"))
	if err != nil {
		t.Fatalf("read App.tsx: %v", err)
	}
	re := regexp.MustCompile(`path="/([^/"]+)`)
	seen := map[string]bool{}
	for _, m := range re.FindAllStringSubmatch(string(src), -1) {
		seg := m[1]
		if strings.HasPrefix(seg, ":") || seen[seg] {
			continue
		}
		seen[seg] = true
		if !IsReserved(seg) {
			t.Errorf("web route first segment %q is not in tenancy.Reserved", seg)
		}
	}
	if len(seen) == 0 {
		t.Fatal("no routes found in App.tsx; the regexp is wrong")
	}
}
