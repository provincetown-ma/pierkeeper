package platform_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/platform"
)

// SetTown refuses a website that is not an http or https address, and a geoid that is not 10
// digits, before any database work. The service needs no store.
func TestSetTownRefusesBadInput(t *testing.T) {
	ctx := context.Background()
	svc := platform.NewService(nil, nil, nil, nil)
	geoid := "2500155500"
	for name, w := range map[string]string{
		"ftp":            "ftp://provincetown.org",
		"no scheme":      "www.provincetown-ma.gov",
		"no host":        "https://",
		"too long":       "https://x.org/" + strings.Repeat("a", 300),
		"javascript url": "javascript:alert(1)",
	} {
		if _, err := svc.SetTown(ctx, platform.Actor{}, uuid.New(), platform.TownParams{TownGeoid: &geoid, Website: &w}); !errors.Is(err, platform.ErrInvalidWebsite) {
			t.Fatalf("%s: website %q: err=%v, want ErrInvalidWebsite", name, w, err)
		}
	}
	for _, g := range []string{"25001", "250015550x", "25001555001"} {
		if _, err := svc.SetTown(ctx, platform.Actor{}, uuid.New(), platform.TownParams{TownGeoid: &g}); !errors.Is(err, platform.ErrTownNotFound) {
			t.Fatalf("geoid %q: err=%v, want ErrTownNotFound", g, err)
		}
	}
}

// SearchTowns needs 2 characters after it removes commas and spaces.
func TestSearchTownsNeedsTwoCharacters(t *testing.T) {
	svc := platform.NewService(nil, nil, nil, nil)
	for _, q := range []string{"", " ", "p", " ,p, "} {
		if _, err := svc.SearchTowns(context.Background(), q); !errors.Is(err, platform.ErrShortQuery) {
			t.Fatalf("query %q: err=%v, want ErrShortQuery", q, err)
		}
	}
}

// Create refuses a blank name and a bad town geoid before any database work.
func TestCreateRefusesBadNameAndTownGeoid(t *testing.T) {
	svc := platform.NewService(nil, nil, nil, nil)
	if _, err := svc.Create(context.Background(), platform.Actor{}, platform.CreateParams{Slug: "truro", Name: "   "}); !errors.Is(err, platform.ErrInvalidName) {
		t.Fatalf("blank name: err=%v, want ErrInvalidName", err)
	}
	for _, bad := range []string{"25001", "250017060x", "25001706051"} {
		if _, err := svc.Create(context.Background(), platform.Actor{}, platform.CreateParams{Slug: "truro", Name: "Truro", TownGeoid: &bad}); !errors.Is(err, platform.ErrTownNotFound) {
			t.Fatalf("bad geoid %q: err=%v, want ErrTownNotFound", bad, err)
		}
	}
}

// SetTownHidden refuses a geoid that is not 10 digits before any database work.
func TestSetTownHiddenRefusesBadGeoid(t *testing.T) {
	svc := platform.NewService(nil, nil, nil, nil)
	for _, bad := range []string{"", "25001", "250017060x", "25001706051"} {
		if _, err := svc.SetTownHidden(context.Background(), platform.Actor{}, bad, true); !errors.Is(err, platform.ErrInvalidGeoid) {
			t.Fatalf("geoid %q: err=%v, want ErrInvalidGeoid", bad, err)
		}
	}
}
