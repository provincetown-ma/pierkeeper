// Package previewdb gives a Railway PR review environment a copy of staging's database.
//
// Railway makes a new environment for each pull request. It copies the staging services,
// so the PR gets its own web service and its own harbor-db service with a NEW EMPTY volume,
// and it inherits staging's variables. The deploy runs /migrate before /server. Seed runs
// first in /migrate: on the first deploy of a PR environment it streams pg_dump of staging
// into the empty database, so reviewers see real staging records. Then the migrations of
// the PR branch run on top of the copy.
//
// Seed does nothing outside a PR environment. It never writes to the source, it refuses a
// target that is not a Railway private host or the local machine, and it runs only once.
package previewdb

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/arelenglish/harbor_master/backend/internal/db"
)

// DefaultTenantSlug is the municipality that the preview's own host serves.
const DefaultTenantSlug = "provincetown"

// Config holds what Seed reads. ConfigFromEnv fills it from the environment.
type Config struct {
	// SourceURL is staging's superuser URL through its public TCP proxy
	// (PREVIEW_SEED_FROM_URL). Empty ⇒ Seed does nothing.
	SourceURL string
	// TargetURL is this environment's superuser URL (DATABASE_URL).
	TargetURL string
	// EnvironmentName is RAILWAY_ENVIRONMENT_NAME, for example "harbor-master-pr-12".
	EnvironmentName string
	// PublicDomain is RAILWAY_PUBLIC_DOMAIN, the generated host of the PR web service.
	PublicDomain string
	// TenantSlug is PREVIEW_TENANT_SLUG: the tenant that PublicDomain serves.
	TenantSlug string
	// AppPassword is HARBOR_APP_DB_PASSWORD, used when Seed must create harbor_app.
	AppPassword string
	// PgDump and Psql are the client programs. Empty ⇒ "pg_dump" and "psql" on PATH.
	PgDump string
	Psql   string
}

// ConfigFromEnv reads the Config from the process environment.
func ConfigFromEnv() Config {
	return Config{
		SourceURL:       os.Getenv("PREVIEW_SEED_FROM_URL"),
		TargetURL:       os.Getenv("DATABASE_URL"),
		EnvironmentName: os.Getenv("RAILWAY_ENVIRONMENT_NAME"),
		PublicDomain:    os.Getenv("RAILWAY_PUBLIC_DOMAIN"),
		TenantSlug:      os.Getenv("PREVIEW_TENANT_SLUG"),
		AppPassword:     os.Getenv("HARBOR_APP_DB_PASSWORD"),
	}
}

// Result says whether Seed copied the database, and why or why not.
type Result struct {
	Seeded bool
	Reason string
}

// IsPreview reports whether a Railway environment name is a PR environment. Railway names
// them after the project and the pull request, for example "harbor-master-pr-12". A name
// is a preview when it contains "-pr-" or starts with "pr-". "staging" and "production"
// are never previews.
func IsPreview(envName string) bool {
	n := strings.ToLower(strings.TrimSpace(envName))
	if n == "" || n == "staging" || n == "production" {
		return false
	}
	return strings.Contains(n, "-pr-") || strings.HasPrefix(n, "pr-")
}

// endpoint is the host, port and database name of a connection URL.
type endpoint struct {
	Host     string
	Port     uint16
	Database string
}

func (e endpoint) String() string { return fmt.Sprintf("%s:%d/%s", e.Host, e.Port, e.Database) }

func parseEndpoint(raw string) (endpoint, error) {
	cfg, err := pgconn.ParseConfig(raw)
	if err != nil {
		// The pgconn error can quote the URL; give only a plain reason.
		return endpoint{}, errors.New("the URL is not a valid PostgreSQL connection URL")
	}
	return endpoint{Host: strings.ToLower(cfg.Host), Port: cfg.Port, Database: cfg.Database}, nil
}

func isRailwayPrivate(host string) bool { return strings.HasSuffix(host, ".railway.internal") }

func isLocal(host string) bool { return host == "localhost" || host == "127.0.0.1" }

// checkEndpoints refuses a pair of URLs that Seed must not use. The target must be a
// Railway private host (in a PR environment it is the PR's own database) or the local
// machine (tests). The source must not be a Railway private host, because inside a PR
// environment that name resolves to the PR's own database. Source and target must differ.
func checkEndpoints(source, target string) (src, dst endpoint, err error) {
	src, err = parseEndpoint(source)
	if err != nil {
		return src, dst, fmt.Errorf("PREVIEW_SEED_FROM_URL: %w", err)
	}
	dst, err = parseEndpoint(target)
	if err != nil {
		return src, dst, fmt.Errorf("DATABASE_URL: %w", err)
	}
	if !isRailwayPrivate(dst.Host) && !isLocal(dst.Host) {
		return src, dst, fmt.Errorf("refusing to seed %s: the target must be a *.railway.internal host, localhost or 127.0.0.1", dst.Host)
	}
	if isRailwayPrivate(src.Host) {
		return src, dst, fmt.Errorf("refusing to copy from %s: in a PR environment a *.railway.internal host is the PR's own database; use staging's public TCP proxy", src.Host)
	}
	if src == dst {
		return src, dst, fmt.Errorf("refusing to seed: the source and the target are the same database (%s)", dst)
	}
	return src, dst, nil
}

// Seed copies the source database into the target database once, in a PR environment.
// See the package comment for the rules.
func Seed(ctx context.Context, cfg Config) (Result, error) {
	if !IsPreview(cfg.EnvironmentName) {
		r := Result{Reason: fmt.Sprintf("environment %q is not a PR environment", cfg.EnvironmentName)}
		log.Printf("preview seed: skipped: %s", r.Reason)
		return r, nil
	}
	if cfg.SourceURL == "" {
		r := Result{Reason: "PREVIEW_SEED_FROM_URL is not set"}
		log.Printf("preview seed: skipped: %s", r.Reason)
		return r, nil
	}
	if cfg.TargetURL == "" {
		return Result{}, errors.New("DATABASE_URL is required")
	}
	src, dst, err := checkEndpoints(cfg.SourceURL, cfg.TargetURL)
	if err != nil {
		return Result{}, err
	}
	slug := cfg.TenantSlug
	if slug == "" {
		slug = DefaultTenantSlug
	}

	conn, err := pgx.Connect(ctx, cfg.TargetURL)
	if err != nil {
		return Result{}, fmt.Errorf("connect to the target database %s: %w", dst, err)
	}
	defer conn.Close(ctx)

	seeded, err := alreadySeeded(ctx, conn)
	if err != nil {
		return Result{}, err
	}
	if seeded {
		// Make sure of the preview host anyway: an earlier deploy may have stopped after
		// the copy and before this step. The step changes nothing when the row exists.
		if err := ensureDomain(ctx, conn, cfg.PublicDomain, slug); err != nil {
			return Result{}, err
		}
		r := Result{Reason: "the target database already has migrations; it was seeded or migrated before"}
		log.Printf("preview seed: skipped: %s", r.Reason)
		return r, nil
	}

	created, err := db.EnsureAppRole(ctx, conn, cfg.AppPassword)
	if err != nil {
		return Result{}, err
	}
	if created {
		log.Printf("preview seed: created the %s role", db.AppRoleName)
	}

	log.Printf("preview seed: copying %s into %s (environment %s)", src, dst, cfg.EnvironmentName)
	start := time.Now()
	if err := copyDatabase(ctx, cfg, dbSettingsSQL); err != nil {
		return Result{}, err
	}
	log.Printf("preview seed: copy done in %s", time.Since(start).Round(time.Millisecond))

	if err := ensureDomain(ctx, conn, cfg.PublicDomain, slug); err != nil {
		return Result{}, err
	}
	return Result{Seeded: true, Reason: "copied " + src.String()}, nil
}

// alreadySeeded reports whether the target has a schema_migrations table with a row.
func alreadySeeded(ctx context.Context, conn *pgx.Conn) (bool, error) {
	var exists bool
	if err := conn.QueryRow(ctx, `SELECT to_regclass('public.schema_migrations') IS NOT NULL`).Scan(&exists); err != nil {
		return false, fmt.Errorf("check schema_migrations: %w", err)
	}
	if !exists {
		return false, nil
	}
	var hasRow bool
	if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM public.schema_migrations)`).Scan(&hasRow); err != nil {
		return false, fmt.Errorf("read schema_migrations: %w", err)
	}
	return hasRow, nil
}

// dbSettingsSQL re-applies the database-level settings of migrations 0035 and 0036.
// pg_dump does not carry ALTER DATABASE … SET (only --create does), and those migrations do
// not run again on the copy. The statements are the same as in the migrations, so the
// raster upload (GTiff) and the tile render (PNG) work in the preview.
const dbSettingsSQL = `
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET postgis.gdal_enabled_drivers = %L', current_database(), 'GTiff PNG');
  EXECUTE format('ALTER DATABASE %I SET postgis.enable_outdb_rasters = %L', current_database(), 'false');
END $$;
`

// hostRe and slugRe keep the values of the domain step plain.
var (
	hostRe = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)
	slugRe = regexp.MustCompile(`^[a-z0-9-]+$`)
)

// ensureDomain adds a non-primary tenant_domains row so the preview's generated host
// serves the tenant with the given slug. It skips an empty domain, a domain that already
// has a row, and a slug that does not exist (it logs that and continues).
func ensureDomain(ctx context.Context, conn *pgx.Conn, domain, slug string) error {
	domain = strings.ToLower(strings.TrimSpace(domain))
	if domain == "" {
		log.Printf("preview seed: RAILWAY_PUBLIC_DOMAIN is not set; no preview host added")
		return nil
	}
	if !hostRe.MatchString(domain) {
		return fmt.Errorf("RAILWAY_PUBLIC_DOMAIN %q is not a host name", domain)
	}
	if !slugRe.MatchString(slug) {
		return fmt.Errorf("PREVIEW_TENANT_SLUG %q is not a slug", slug)
	}
	var tenantID string
	err := conn.QueryRow(ctx, `SELECT id::text FROM tenants WHERE slug = $1`, slug).Scan(&tenantID)
	if errors.Is(err, pgx.ErrNoRows) {
		log.Printf("preview seed: no tenant with slug %q; no preview host added for %s", slug, domain)
		return nil
	}
	if err != nil {
		return fmt.Errorf("find tenant %q: %w", slug, err)
	}
	tag, err := conn.Exec(ctx, `
		INSERT INTO tenant_domains (tenant_id, hostname, is_primary)
		VALUES ($1::uuid, $2, false)
		ON CONFLICT (hostname) DO NOTHING`, tenantID, domain)
	if err != nil {
		return fmt.Errorf("add the preview host %s: %w", domain, err)
	}
	if tag.RowsAffected() > 0 {
		log.Printf("preview seed: %s now serves tenant %q", domain, slug)
	}
	return nil
}

// connArgs takes the password out of a connection URL. The password then goes to the
// child process in PGPASSWORD, not on its command line, where any process could read it.
func connArgs(raw string) (dsn, password string, err error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") {
		return "", "", errors.New("use a postgres:// connection URL")
	}
	if u.User != nil {
		password, _ = u.User.Password()
		u.User = url.User(u.User.Username())
	}
	return u.String(), password, nil
}

// clientEnv is the environment of a client program: this process's, with the password,
// and with the server notices that a restore prints ("does not exist, skipping") turned off.
func clientEnv(password string) []string {
	env := append(os.Environ(), "PGOPTIONS=-c client_min_messages=warning")
	if password != "" {
		env = append(env, "PGPASSWORD="+password)
	}
	return env
}

// copyDatabase streams pg_dump of the source into psql on the target. Nothing is buffered:
// the dump flows through a pipe. psql runs the whole restore in ONE transaction
// (--single-transaction), so a failed restore leaves the target empty, and the next deploy
// tries again. The settings SQL goes into the same transaction after the dump.
//
// psql commits when its input ends. So psql must never see the end of its input after a
// failed or cut-off dump, or it would commit a part of the data. On any dump error the
// function kills psql instead of closing its input.
func copyDatabase(ctx context.Context, cfg Config, afterSQL string) error {
	srcDSN, srcPW, err := connArgs(cfg.SourceURL)
	if err != nil {
		return fmt.Errorf("PREVIEW_SEED_FROM_URL: %w", err)
	}
	dstDSN, dstPW, err := connArgs(cfg.TargetURL)
	if err != nil {
		return fmt.Errorf("DATABASE_URL: %w", err)
	}
	pgDump, psql := cfg.PgDump, cfg.Psql
	if pgDump == "" {
		pgDump = "pg_dump"
	}
	if psql == "" {
		psql = "psql"
	}

	// --clean --if-exists: the postgis image creates postgis, postgis_topology,
	// fuzzystrmatch and postgis_tiger_geocoder (with the tiger and topology schemas) in
	// every new database. Without the drops, "CREATE SCHEMA tiger" fails on the target.
	// The ACLs stay in the dump (no --no-acl), so harbor_app keeps its table privileges
	// and its default privileges. Sessions are not copied: a staging sign-in must not
	// work in a preview.
	dump := exec.CommandContext(ctx, pgDump, // #nosec G204 -- pg_dump/psql from config; the URLs come from deploy variables, never a request
		"--no-owner", "--clean", "--if-exists", "--format=plain",
		"--exclude-table-data=public.sessions",
		"--dbname="+srcDSN)
	dump.Env = clientEnv(srcPW)
	dumpErr := &tailBuffer{}
	dump.Stderr = dumpErr
	dumpOut, err := dump.StdoutPipe()
	if err != nil {
		return fmt.Errorf("pg_dump pipe: %w", err)
	}

	restore := exec.CommandContext(ctx, psql, // #nosec G204 -- pg_dump/psql from config; the URLs come from deploy variables, never a request
		"--no-psqlrc", "--quiet", "--single-transaction",
		"--set=ON_ERROR_STOP=1",
		"--dbname="+dstDSN)
	restore.Env = clientEnv(dstPW)
	restoreErr := &tailBuffer{}
	restore.Stderr = restoreErr
	restore.Stdout = io.Discard
	restoreIn, err := restore.StdinPipe()
	if err != nil {
		return fmt.Errorf("psql pipe: %w", err)
	}

	if err := restore.Start(); err != nil {
		return fmt.Errorf("start psql: %w", err)
	}
	if err := dump.Start(); err != nil {
		_ = restore.Process.Kill()
		_ = restore.Wait()
		return fmt.Errorf("start pg_dump: %w", err)
	}

	_, copyErr := io.Copy(restoreIn, dumpOut)
	if copyErr != nil {
		// psql stopped reading (it failed); pg_dump may be blocked on a full pipe.
		_ = dump.Process.Kill()
	}
	dumpWaitErr := dump.Wait()
	if copyErr == nil && dumpWaitErr == nil {
		_, copyErr = io.WriteString(restoreIn, afterSQL)
	}
	if copyErr != nil || dumpWaitErr != nil {
		_ = restore.Process.Kill()
		restoreWaitErr := restore.Wait()
		switch {
		case dumpWaitErr != nil && copyErr == nil:
			return fmt.Errorf("pg_dump failed (%v): %s", dumpWaitErr, dumpErr.String())
		case restoreWaitErr != nil && restoreErr.Len() > 0:
			return fmt.Errorf("psql failed (%v): %s", restoreWaitErr, restoreErr.String())
		default:
			return fmt.Errorf("copy failed: %v; pg_dump: %s; psql: %s", copyErr, dumpErr.String(), restoreErr.String())
		}
	}
	if err := restoreIn.Close(); err != nil {
		_ = restore.Process.Kill()
		_ = restore.Wait()
		return fmt.Errorf("close psql input: %w", err)
	}
	if err := restore.Wait(); err != nil {
		return fmt.Errorf("psql failed (%v): %s", err, restoreErr.String())
	}
	return nil
}

// tailBuffer keeps the last 8 KB written to it, for an error message.
type tailBuffer struct{ b []byte }

const tailMax = 8 << 10

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.b = append(t.b, p...)
	if len(t.b) > tailMax {
		t.b = t.b[len(t.b)-tailMax:]
	}
	return len(p), nil
}

func (t *tailBuffer) Len() int { return len(t.b) }

func (t *tailBuffer) String() string { return strings.TrimSpace(string(t.b)) }
