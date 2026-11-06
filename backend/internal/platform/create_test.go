package platform_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/platform"
)

// TestCreateRefusesReservedSlug proves that Create refuses a slug that the router uses for
// its own paths, a slug longer than 80 characters, and a slug that is not valid. The check runs before any database work, so the service needs no store.
func TestCreateRefusesReservedSlug(t *testing.T) {
	svc := platform.NewService(nil, nil, nil, nil)
	for _, sl := range []string{"login", "api", "admin", " Login ", strings.Repeat("a", 81), "bad slug", ""} {
		if _, err := svc.Create(context.Background(), platform.Actor{}, platform.CreateParams{Slug: sl, Name: "Town"}); !errors.Is(err, platform.ErrInvalidSlug) {
			t.Fatalf("slug %q: err=%v, want ErrInvalidSlug", sl, err)
		}
	}
}
