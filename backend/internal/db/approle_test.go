package db

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

// fakeExecer records statements. lookupRows is the row count of the role lookup;
// createErr is the error of a CREATE ROLE.
type fakeExecer struct {
	lookupRows int
	createErr  error
	stmts      []string
}

func (f *fakeExecer) Exec(_ context.Context, sql string, _ ...any) (pgconn.CommandTag, error) {
	f.stmts = append(f.stmts, sql)
	switch {
	case strings.HasPrefix(sql, "SELECT"):
		if f.lookupRows > 0 {
			return pgconn.NewCommandTag("SELECT 1"), nil
		}
		return pgconn.NewCommandTag("SELECT 0"), nil
	case strings.HasPrefix(sql, "CREATE ROLE"):
		return pgconn.NewCommandTag("CREATE ROLE"), f.createErr
	}
	return pgconn.NewCommandTag("ALTER ROLE"), nil
}

func TestEnsureAppRole(t *testing.T) {
	ctx := context.Background()

	exists := &fakeExecer{lookupRows: 1}
	created, err := EnsureAppRole(ctx, exists, "pw")
	if err != nil || created || len(exists.stmts) != 1 {
		t.Fatalf("existing role: created=%v err=%v stmts=%q", created, err, exists.stmts)
	}

	missing := &fakeExecer{}
	created, err = EnsureAppRole(ctx, missing, "it's")
	if err != nil || !created {
		t.Fatalf("missing role: created=%v err=%v", created, err)
	}
	create := missing.stmts[1]
	for _, want := range []string{"CREATE ROLE harbor_app LOGIN PASSWORD 'it''s'", "NOSUPERUSER", "NOBYPASSRLS"} {
		if !strings.Contains(create, want) {
			t.Errorf("CREATE = %q, want it to contain %q", create, want)
		}
	}

	dev := &fakeExecer{}
	if _, err := EnsureAppRole(ctx, dev, ""); err != nil || !strings.Contains(dev.stmts[1], "'"+DevAppRolePassword+"'") {
		t.Fatalf("empty password: want the 0005 development password, got %q (%v)", dev.stmts, err)
	}

	race := &fakeExecer{createErr: &pgconn.PgError{Code: "42710"}}
	if created, err := EnsureAppRole(ctx, race, "pw"); err != nil || created {
		t.Fatalf("created by another process: created=%v err=%v; want false, nil", created, err)
	}

	broken := &fakeExecer{createErr: errors.New("boom")}
	if _, err := EnsureAppRole(ctx, broken, "pw"); err == nil {
		t.Fatal("a failed CREATE: want an error")
	}
}

func TestRotateAppRolePassword(t *testing.T) {
	f := &fakeExecer{}
	if err := RotateAppRolePassword(context.Background(), f, "a'b"); err != nil {
		t.Fatal(err)
	}
	if f.stmts[0] != "ALTER ROLE harbor_app PASSWORD 'a''b'" {
		t.Fatalf("ALTER = %q", f.stmts[0])
	}
}
