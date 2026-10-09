// Package testutil provides integration-test database setup.
//
// Two modes, selected at runtime:
//   - If HARBOR_TEST_DATABASE_URL is set, tests run against that external
//     PostgreSQL+PostGIS server. Each call creates a fresh, uniquely-named
//     database (dropped on cleanup) so packages can run with `go test ./...`
//     without colliding. Use this when Docker is unavailable.
//   - Otherwise, an ephemeral testcontainers PostGIS container is started
//     (hermetic; the default for CI). Requires a running Docker daemon.
//
// Both modes return a superuser/owner DSN to a clean database ready for migrations.
package testutil

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/testcontainers/testcontainers-go"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/wait"
)

// The feed never fails an action: a feed row that cannot be written is logged and dropped
// (feed.Guard). In tests a dropped row is a defect, so every test that uses a database fails
// when a row was dropped while it ran. A test that drops a row on purpose replaces the hook
// with feed.OnDrop for that step and puts this one back.
var (
	dropMu sync.Mutex
	drops  []string
)

func init() {
	feed.OnDrop(RecordFeedDrop)
}

// RecordFeedDrop is the test hook for a dropped feed row (see feed.OnDrop).
func RecordFeedDrop(kind string, err error) {
	dropMu.Lock()
	defer dropMu.Unlock()
	drops = append(drops, fmt.Sprintf("%s: %v", kind, err))
}

// failOnFeedDrops fails t when a feed row was dropped after the test started. With parallel
// tests, a drop can also fail a test that ran at the same time; the message names the row.
func failOnFeedDrops(t *testing.T) {
	dropMu.Lock()
	start := len(drops)
	dropMu.Unlock()
	t.Cleanup(func() {
		dropMu.Lock()
		defer dropMu.Unlock()
		for _, d := range drops[start:] {
			t.Errorf("a feed row was dropped: %s", d)
		}
	})
}

// RequirePostgis returns a superuser DSN to a clean PostgreSQL+PostGIS database.
func RequirePostgis(t *testing.T) string {
	t.Helper()
	failOnFeedDrops(t)
	if base := os.Getenv("HARBOR_TEST_DATABASE_URL"); base != "" {
		return freshExternalDB(t, base)
	}
	return startContainer(t)
}

func freshExternalDB(t *testing.T, baseDSN string) string {
	t.Helper()
	ctx := context.Background()
	dbName := uniqueDBName(t)

	admin, err := pgx.Connect(ctx, baseDSN)
	if err != nil {
		t.Fatalf("connect external test server: %v", err)
	}
	if _, err := admin.Exec(ctx, fmt.Sprintf("DROP DATABASE IF EXISTS %s WITH (FORCE)", dbName)); err != nil {
		t.Fatalf("drop pre-existing test db: %v", err)
	}
	if _, err := admin.Exec(ctx, fmt.Sprintf("CREATE DATABASE %s", dbName)); err != nil {
		t.Fatalf("create test db: %v", err)
	}
	_ = admin.Close(ctx)

	t.Cleanup(func() {
		a, err := pgx.Connect(context.Background(), baseDSN)
		if err != nil {
			return
		}
		defer a.Close(context.Background())
		_, _ = a.Exec(context.Background(), fmt.Sprintf("DROP DATABASE IF EXISTS %s WITH (FORCE)", dbName))
	})

	u, err := url.Parse(baseDSN)
	if err != nil {
		t.Fatalf("parse base dsn: %v", err)
	}
	u.Path = "/" + dbName
	return u.String()
}

// uniqueDBName derives a Postgres-safe, per-test, per-process database name.
func uniqueDBName(t *testing.T) string {
	repl := strings.NewReplacer("/", "_", " ", "_", "-", "_", ".", "_")
	name := strings.ToLower(repl.Replace(t.Name()))
	if len(name) > 40 {
		name = name[:40]
	}
	return fmt.Sprintf("harbor_test_%s_%d", name, os.Getpid())
}

func startContainer(t *testing.T) string {
	t.Helper()
	ctx := context.Background()
	// Multi-arch PostGIS (native arm64 + amd64); official postgis/postgis is
	// amd64-only and segfaults under QEMU on Apple Silicon.
	c, err := tcpostgres.Run(ctx, "imresamu/postgis:16-3.4",
		tcpostgres.WithDatabase("harbor"),
		tcpostgres.WithUsername("postgres"),
		tcpostgres.WithPassword("postgres"),
		testcontainers.WithWaitStrategy(
			wait.ForLog("database system is ready to accept connections").
				WithOccurrence(2).WithStartupTimeout(90*time.Second)),
	)
	if err != nil {
		t.Fatalf("start container (is Docker running? set HARBOR_TEST_DATABASE_URL to use an external DB): %v", err)
	}
	t.Cleanup(func() { _ = c.Terminate(ctx) })
	dsn, err := c.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		t.Fatalf("conn string: %v", err)
	}
	return dsn
}

// AppDSN rewrites a superuser DSN to connect as the non-superuser harbor_app role
// (created by migration 0005). RLS applies to this role.
func AppDSN(t *testing.T, superDSN string) string {
	t.Helper()
	u, err := url.Parse(superDSN)
	if err != nil {
		t.Fatalf("parse dsn: %v", err)
	}
	u.User = url.UserPassword("harbor_app", "harbor_app_dev_pw")
	return u.String()
}
