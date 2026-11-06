// Package previewdb loads demo data into a Railway PR review environment.
//
// Railway makes a new environment for each pull request. It copies the staging services,
// so the PR gets its own web service and its own harbor-db service with a NEW EMPTY volume,
// and it inherits staging's variables. The deploy runs /migrate before /server. After the
// migrations, /migrate calls Seed: in a PR environment it loads the demo seed (seed.sql,
// the same data as local development) into the empty database and adds the reviewers'
// accounts. The preview serves its demo towns at /provincetown and /gloucester on its own
// host. That host is its platform host.
//
// A preview never reads or writes another environment's database. Seed does nothing
// outside a PR environment, it refuses a target that is not a Railway private host or the
// local machine, and it loads the demo data only into a database with no municipality.
package previewdb

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/mail"
	"os"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/arelenglish/harbor_master/backend/seed"
)

// Config holds what Seed reads. ConfigFromEnv fills it from the environment.
type Config struct {
	// TargetURL is this environment's superuser URL (DATABASE_URL).
	TargetURL string
	// EnvironmentName is RAILWAY_ENVIRONMENT_NAME, for example "harbor-master-pr-12".
	EnvironmentName string
	// AdminEmails is PREVIEW_ADMIN_EMAILS (comma-separated): the reviewers. Each one gets a
	// platform admin account with no password; they set one through /reset. The emails
	// reach them only when EMAIL_ALLOWLIST allows the address.
	AdminEmails []string
	// SeedSQL is the demo data. Empty ⇒ seed.DemoSQL.
	SeedSQL string
}

// ConfigFromEnv reads the Config from the process environment.
func ConfigFromEnv() Config {
	var admins []string
	for _, e := range strings.Split(os.Getenv("PREVIEW_ADMIN_EMAILS"), ",") {
		if e = strings.TrimSpace(e); e != "" {
			admins = append(admins, e)
		}
	}
	return Config{
		TargetURL:       os.Getenv("DATABASE_URL"),
		EnvironmentName: os.Getenv("RAILWAY_ENVIRONMENT_NAME"),
		AdminEmails:     admins,
	}
}

// Result says whether Seed loaded the demo data, and why or why not.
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

// hostRe accepts a plain host name with at least two labels.
var hostRe = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)

// PlatformHostFor returns the platform host of a server. A PR environment is reached on its
// own generated host (publicDomain), so that host is its platform host. Any other
// environment, or an empty or invalid publicDomain, keeps the current host.
func PlatformHostFor(envName, publicDomain, current string) string {
	if !IsPreview(envName) {
		return current
	}
	if d := strings.ToLower(strings.TrimSpace(publicDomain)); hostRe.MatchString(d) {
		return d
	}
	return current
}

// Banner is the environment banner of a PR environment: "Preview · harbor-master-pr-12".
func Banner(envName string) string { return "Preview · " + strings.TrimSpace(envName) }

// checkTarget refuses a target that is not a Railway private host (in a PR environment it
// is the PR's own database) or the local machine (tests).
func checkTarget(target string) error {
	cfg, err := pgconn.ParseConfig(target)
	if err != nil {
		// The pgconn error can quote the URL; give only a plain reason.
		return errors.New("DATABASE_URL is not a valid PostgreSQL connection URL")
	}
	host := strings.ToLower(cfg.Host)
	if strings.HasSuffix(host, ".railway.internal") || host == "localhost" || host == "127.0.0.1" {
		return nil
	}
	return fmt.Errorf("refusing to seed %s: the target must be a *.railway.internal host, localhost or 127.0.0.1", host)
}

// Seed loads the demo data into a PR environment's database. Run it after the migrations.
// See the package comment for the rules.
func Seed(ctx context.Context, cfg Config) (Result, error) {
	if !IsPreview(cfg.EnvironmentName) {
		r := Result{Reason: fmt.Sprintf("environment %q is not a PR environment", cfg.EnvironmentName)}
		log.Printf("preview seed: skipped: %s", r.Reason)
		return r, nil
	}
	if cfg.TargetURL == "" {
		return Result{}, errors.New("DATABASE_URL is required")
	}
	if err := checkTarget(cfg.TargetURL); err != nil {
		return Result{}, err
	}
	sql := cfg.SeedSQL
	if sql == "" {
		sql = seed.DemoSQL
	}

	conn, err := pgx.Connect(ctx, cfg.TargetURL)
	if err != nil {
		return Result{}, fmt.Errorf("connect to the target database: %w", err)
	}
	defer conn.Close(ctx)

	var tenants int
	if err := conn.QueryRow(ctx, `SELECT count(*) FROM tenants`).Scan(&tenants); err != nil {
		return Result{}, fmt.Errorf("count tenants (run the migrations first): %w", err)
	}
	r := Result{Reason: "the database already has municipalities; the demo data was loaded before"}
	if tenants == 0 {
		// One transaction: a failed seed leaves the database empty, and the next deploy
		// tries again. With no arguments, pgx sends the file as one simple query, so the
		// many statements and the DO blocks run as written.
		if err := pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, sql)
			return err
		}); err != nil {
			return Result{}, fmt.Errorf("load the demo data: %w", err)
		}
		r = Result{Seeded: true, Reason: "loaded the demo data"}
		log.Printf("preview seed: loaded the demo data (environment %s)", cfg.EnvironmentName)
	} else {
		log.Printf("preview seed: %s", r.Reason)
	}

	// This step runs on every deploy: it changes nothing when it was done before, and
	// an earlier deploy may have stopped between the seed and it.
	if err := ensureAdmins(ctx, conn, cfg.AdminEmails); err != nil {
		return Result{}, err
	}
	return r, nil
}

// ensureAdmins gives each reviewer a platform admin identity with no password. An
// existing identity keeps its password and becomes a platform admin.
func ensureAdmins(ctx context.Context, conn *pgx.Conn, emails []string) error {
	for _, raw := range emails {
		addr, err := mail.ParseAddress(raw)
		if err != nil || addr.Name != "" || !strings.Contains(addr.Address, "@") {
			return fmt.Errorf("PREVIEW_ADMIN_EMAILS: %q is not one plain email address", raw)
		}
		email := strings.ToLower(addr.Address)
		if _, err := conn.Exec(ctx, `
			INSERT INTO identities (email, is_platform_admin, status)
			VALUES ($1, true, 'active')
			ON CONFLICT (email) DO UPDATE SET is_platform_admin = true`, email); err != nil {
			return fmt.Errorf("add the reviewer %s: %w", email, err)
		}
		log.Printf("preview seed: %s is a platform admin (set a password at /reset)", email)
	}
	return nil
}
