package platform_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/permits"
	"github.com/arelenglish/harbor_master/backend/internal/platform"
	"github.com/arelenglish/harbor_master/backend/internal/profile"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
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

// TestCreateRejectsSlugAliasAndLiveSlugCollision verifies that Create refuses a slug present
// in tenant_slug_aliases or tenants.slug with ErrConflict, while allowing a free slug.
func TestCreateRejectsSlugAliasAndLiveSlugCollision(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	superDSN := testutil.MigratedPostgis(t)
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer superPool.Close()

	var tid uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('provincetown-ma', 'Provincetown') RETURNING id`).Scan(&tid); err != nil {
		t.Fatal(err)
	}
	if _, err := superPool.Exec(ctx, `INSERT INTO tenant_slug_aliases (slug, tenant_id) VALUES ('provincetown', $1)`, tid); err != nil {
		t.Fatal(err)
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	defer appPool.Close()
	store := db.NewStore(appPool)
	svc := platform.NewService(store, permits.NewService(store), vessels.NewService(store), profile.NewService(store))
	actor := platform.Actor{Email: "ops@harbor.app"}

	for _, taken := range []string{"provincetown", "provincetown-ma"} {
		if _, err := svc.Create(ctx, actor, platform.CreateParams{Slug: taken, Name: "Dup", PrimaryColor: "#0ea5e9"}); !errors.Is(err, platform.ErrConflict) {
			t.Fatalf("slug %q: err = %v, want ErrConflict", taken, err)
		}
	}
	created, err := svc.Create(ctx, actor, platform.CreateParams{Slug: "truro-ma", Name: "Truro", PrimaryColor: "#0ea5e9"})
	if err != nil {
		t.Fatalf("free slug truro-ma failed: %v", err)
	}
	if created.Slug != "truro-ma" {
		t.Fatalf("created slug = %q, want truro-ma", created.Slug)
	}
}
