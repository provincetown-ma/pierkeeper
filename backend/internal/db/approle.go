package db

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"
)

// AppRoleName is the runtime role of the server (migration 0005). It is not a superuser
// and has NOBYPASSRLS, so row-level security applies to it (convention #5).
const AppRoleName = "harbor_app"

// DevAppRolePassword is the password migration 0005 gives the role. Production and
// staging replace it from HARBOR_APP_DB_PASSWORD (cmd/migrate).
const DevAppRolePassword = "harbor_app_dev_pw"

// Execer is the part of a pgx connection or pool that these helpers need.
type Execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// passwordLiteral quotes a password as a SQL string literal. CREATE ROLE and ALTER ROLE
// are utility statements and cannot take bind parameters. The password is a trusted
// environment secret, and the function doubles each single quote.
func passwordLiteral(pw string) string {
	return "'" + strings.ReplaceAll(pw, "'", "''") + "'"
}

// RotateAppRolePassword sets the password of harbor_app.
func RotateAppRolePassword(ctx context.Context, conn Execer, pw string) error {
	if _, err := conn.Exec(ctx, "ALTER ROLE "+AppRoleName+" PASSWORD "+passwordLiteral(pw)); err != nil {
		return fmt.Errorf("rotate %s password: %w", AppRoleName, err)
	}
	return nil
}

// EnsureAppRole creates harbor_app with the same attributes as migration 0005 when the
// role does not exist. An empty password gives the role the 0005 development password.
// It changes nothing when the role exists. It reports whether it created the role.
func EnsureAppRole(ctx context.Context, conn Execer, pw string) (bool, error) {
	if pw == "" {
		pw = DevAppRolePassword
	}
	tag, err := conn.Exec(ctx, "SELECT 1 FROM pg_roles WHERE rolname = $1", AppRoleName)
	if err != nil {
		return false, fmt.Errorf("look up %s: %w", AppRoleName, err)
	}
	if tag.RowsAffected() > 0 {
		return false, nil
	}
	create := "CREATE ROLE " + AppRoleName + " LOGIN PASSWORD " + passwordLiteral(pw) +
		" NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"
	if _, err := conn.Exec(ctx, create); err != nil {
		// A second process may have created it between the check and the CREATE.
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "42710" { // duplicate_object
			return false, nil
		}
		return false, fmt.Errorf("create %s: %w", AppRoleName, err)
	}
	return true, nil
}
